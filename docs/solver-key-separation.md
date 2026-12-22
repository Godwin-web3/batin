# Solver key separation

Testnet only, unaudited. Written 2026-12-22; updated same day (audit
Slice D, H2): production is now fail-closed across solver + serverless
relay/shield/quotes + Sei/Stellar modules, role addresses are published
in health, and custody/prover seeds are separated from the quote seed.
Rotation procedure: `docs/key-rotation.md`. Nothing here is deployed;
the first production deploy of this branch disables shared-key roles
until split keys/seeds are set in production env (intended).

## Before: one key, every power

`SOLVER_EVM_PRIVATE_KEY` / `SOLVER_EVM_KEY_FILE` (address
`0xd53802c416195560bdba2b63FfB91F657cDEC6ff` in the deployment records) was
loaded by every solver component:

| Power | Where |
|---|---|
| Destination payout inventory (USDC transfers) | `evmSigner.ts` via `buildSolver` |
| Sei unshield recipient + CCTP burn + `wrapper.execute` self-relay | `cctp.ts`, `stellarRoute.ts` |
| Legacy-pool ASP poster (`approve`) on Base/Elysium/BNB/Celo | `baseRelay.ts`, `privateElysium/Bnb/Celo.ts` |
| CCTP wrapper rescue owner (`rescue()` pays owner) | immutable in deployed wrapper |
| Relay sponsor (transact gas + leaf fee) and gas drip, 5 chains | `baseRelay.ts` |
| Shield-address sweeper: escrow sweep, `claimFee`/`refund`, Sei sweep | `shieldAddress.ts` |
| Legacy ShieldVault operator (can redirect sweeps) | immutable in deployed factories |
| Private-inventory shielder (Elysium/BNB/Celo USDC/MockUSDC) | `privateElysium/Bnb/Celo.ts` |
| Deployer of Robinhood/BNB/Celo testnet pools | deployment records |

One leak = every stablecoin float, every gas float on seven chains, ASP
approval power, wrapper rescue, and vault-sweep redirection. The Batin seed
(`SOLVER_SEED_*`), quote HMAC (`SOLVER_HMAC_SECRET`), Stellar relayer/ASP
keys, and the web Sei relayer/ASP env vars were already separate names; the
web pair could still silently hold the same value.

## After: one key per role

`packages/solver/src/keys.ts`. Each component loads only its role key; each
role holds only its own float and rotates independently.

| Role | Env (file form preferred) | Holds / can do | Blast radius if leaked |
|---|---|---|---|
| payout | `SOLVER_PAYOUT_KEY_FILE` | destination USDC inventory | payout inventory only |
| cctp | `SOLVER_CCTP_KEY_FILE` | transient unshielded USDC + SEI/Base gas | in-flight claim amount + gas |
| asp | `SOLVER_ASP_KEY_FILE` | gas only; legacy `approve()` | approve pending deposits (delay-only power), gas |
| relay | `SOLVER_RELAY_KEY_FILE` | gas floats, 5 chains | gas floats; cannot move stablecoins |
| sweeper | `SOLVER_SWEEPER_KEY_FILE` | gas + sweep fees | sweep fees/gas; escrow notes stay receiver-bound |
| inventory | `SOLVER_INVENTORY_KEY_FILE` | Elysium/BNB/Celo shield inventory | that inventory only |
| rescue | `SOLVER_RESCUE_ADDRESS` (public only) | wrapper `rescue()` owner | cold/offline; never in hot env |
| seed | `SOLVER_SEED_FILE` (unchanged) | Batin notes | unchanged, already separate |

Rules enforced in code:

- Role env wins; legacy `SOLVER_EVM_*` is a migration fallback with a loud
  per-role warning **outside production only** (preview/local unchanged).
- Production (`BATIN_ENV`/`VERCEL_ENV`/`NODE_ENV`, preview excluded)
  forces split keys: legacy key present refuses solver startup and fills
  no serverless role; `SOLVER_REQUIRE_SPLIT_KEYS=0` is refused; any two
  roles resolving to the same address disable the affected module
  (relay/ASP, sweeper, quotes, Sei relayer/ASP, Stellar relayer/ASP).
- Seeds split three ways (quote / custody / prover, `packages/solver/src/seeds.ts`):
  production requires all three present and pairwise distinct; legacy
  custody seed is sweep-only during rotation.
- Rescue key material in the hot environment (`SOLVER_RESCUE_PRIVATE_KEY` /
  `SOLVER_RESCUE_KEY_FILE`) refuses to start. Only the public address is
  configured, for alerts and the rescue runbook.
- Key files must be `0600`; env key + key file together is refused.
- Startup logs role **addresses** (public) so operators can verify floats.
- Relay `info()` now reports `relayer` (sponsor) and `aspPoster` separately;
  gen-3 pools report `aspPoster: null`.
- Web: `BATIN_RELAYER_KEY` vs `BATIN_ASP_KEY` same-account disables both
  Sei roles in production; `/api/status` and `/api/solver/health`
  publish every role address + separation problems (env names only).

## What cannot rotate without redeploy (honest blockers)

1. **Legacy ASP poster is immutable** in deployed depth-20 pools
   (Base old pool, Elysium, BNB, Celo): poster = old solver address. Until
   those pools retire, `SOLVER_ASP_KEY_FILE` must still be the old key or
   approvals revert. Gen-3 pools (Base/Robinhood) have no ASP. Sei poster
   is the web `BATIN_ASP_KEY` account (`0x0D95…6D6c` in
   `deployments/atlantic-2.json`), already a different address.
2. **Wrapper rescue owner is immutable** in the deployed CCTP wrapper
   (owner = old solver address). The old key therefore stays the cold
   rescue key for that wrapper; it must come out of every hot role, then
   live offline. A future wrapper deploy sets a fresh cold owner.
3. **Legacy ShieldVault operator is immutable** per factory. Old vault
   sweeps still need the old key as sweeper until vaults drain/retire;
   escrow sweeps are permissionless and rotate immediately.
4. **Stellar pool roles** (`asp_poster=cctp_relayer=operator`) are immutable
   and need redeploy; already scoped out of mainnet beta.

So the end state is: old key = asp (legacy only) + rescue (cold) + legacy
vault sweeper, held offline except the ASP approval float, and every hot
money/gas role on fresh keys. When legacy pools/vaults retire, the old key
is rescue-only and then retired with the wrapper.

## Migration plan (operator steps, no secrets in repo)

1. Generate six fresh keys offline; store each as a `0600` file outside the
   repo (one file per role). Record only the public addresses.
2. Fund floats: payout = destination USDC + gas; cctp = SEI + Base gas;
   relay = gas on Base/Elysium/BNB/Celo/Robinhood; inventory = Celo USDC
   (MockUSDC chains mint); sweeper/asp = gas only. Keep floats small.
3. Set role env vars alongside legacy; restart solver; check startup log
   role addresses and that no `WARNING key-separation` lines remain except
   asp/sweeper if still on the old key for legacy roles.
4. Move remaining stablecoin inventory off the old address to payout /
   inventory addresses; leave only legacy ASP/vault gas on the old key.
5. Set `SOLVER_RESCUE_ADDRESS` to the old address; remove
   `SOLVER_EVM_*` from the hot environment entirely.
6. Set `SOLVER_REQUIRE_SPLIT_KEYS=1`; restart; a clean start is the proof.
   Note: with asp/sweeper still on the old key this will refuse (same
   address across roles) — that refusal is correct until legacy retirement
   or a deliberate, documented exception for testnet.
7. Web: confirm `BATIN_RELAYER_KEY` and `BATIN_ASP_KEY` are different
   accounts in Vercel env; `/api/status` `keySeparation.separated` true.
8. Mainnet: fresh keys per role per environment, rescue + deployer cold,
   no legacy fallback (`SOLVER_REQUIRE_SPLIT_KEYS=1` from day one), floats
   capped to beta limits, rotation runbook rehearsed.

## Tests

`packages/solver/test/key-separation.test.ts` (9 tests): legacy fallback,
role-wins, split-mode refusals (fallback, shared key, rescue-in-hot-env,
hot=rescue), 0600 enforcement, BaseRelay sponsor≠ASP, `rolesInUse`.
Full solver suite 113/113, typecheck clean (2026-12-22).
