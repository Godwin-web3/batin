# Non-upgradeable core + pool migration (decision 2026-12-21)

Godwin's decision: **the core pool is non-upgradeable, no admin key.**
Nobody — including Batin — can change money rules after deployment.
A bug or parameter change means: deploy a successor pool, stop new
deposits to the old one, users migrate. Emergency exit is the guarantee
that migration is always possible without Batin's cooperation.

## Powers table (EVM contracts, this branch)

| Contract | Proxy/upgrade | Owner/admin | Pause | Rescue/sweep | Privileged role that remains |
|---|---|---|---|---|---|
| `BatinPool` | none, no delegatecall | none | none (see sunset) | none | `aspPoster` (immutable): can only `approve` pending deposits into the tree. Cannot move funds, change commitments (hash-bound at shield), block refund/transact/exit. Delay-only. |
| `JoinSplitVerifier` | none | none | none | none | none. Verifier key fixed in bytecode; new ceremony = new verifier + new pool. |
| `EscrowShield` + factory | none (CREATE2 clones of fixed code) | none | none | none | none. Sweep/refund/claimFee are permissionless; fee paid only after pool approval, refund timelocked 7d restoring gross. |
| `CctpShieldWrapper` | none | `owner` (immutable) | none | `rescue` capped at `heldUsdc` (minted-but-not-shielded) + native float; other tokens rejected | Owner can recover held funds to re-issue; cannot touch pool funds or in-flight mints. Plain transfers to the wrapper are NOT rescuable. |
| `ShieldVault` + factory | none | `operator` (immutable) | none | operator sweep can redirect (testnet trust) | **Do not deploy for mainnet.** Carries on-chain SECURITY_NOTICE. EscrowShield replaces it. |
| `BatinNames` | none | none | none | none | Name owner moves own name by signature. Known: signatures not chain/contract-bound (replay across deployments) — fix before mainnet names matter. |
| `MockUSDC` | testnet only | mint/burn test roles | — | — | Never mainnet. |

Immutables in `BatinPool`: verifier, usdc, leafFeeWei, aspPoster,
maxDeposit/poolCap per asset, `depositsCloseAt` (new), tree levels.
Changing any of them is a redeploy + migration, by design.

## Beta kill switches that cannot trap withdrawals

There is deliberately **no on-chain pause**. Incident levers, in order:

1. **App/solver/relayer/ASP stop** (off-chain): stop approving, relaying,
   sponsoring, publishing shield addresses. Users can still self-submit
   transact/emergencyExit and refund pending deposits. Nothing traps.
2. **Immutable deposit sunset** `depositsCloseAt`: beta pools are deployed
   with a close date (e.g. +90 days). After it, `shield()` reverts;
   approve/refund/transact/emergencyExit are untouched (tested:
   `NonUpgradeable.t.sol`). Extending beta life = successor pool, which
   forces the migration drill to be exercised, not theoretical.
3. **Caps** (immutable maxDeposit/poolCap) bound blast radius from day one.

What we cannot do in an incident: freeze exits, seize balances, change
the verifier, raise caps, or extend the sunset. That is the point.

## Migration flow (old pool → successor)

Trigger: bug, ceremony/verifier change, parameter change, sunset, or
tree-fill thresholds (50% deploy successor, 70% default deposits there,
90% stop old-pool approvals — see audit/ceremony docs).

1. Deploy successor pool + verifier + escrow factory; publish addresses,
   constructor args, artifact hashes. App ships config pointing new
   deposits/shield addresses at successor; old pool becomes exit-only in UI.
2. Old deposits stop: sunset passes and/or app/solver/ASP stop routing.
   Pending old deposits: ASP approves or depositor refunds (ragequit).
   Escrow arrivals to old addresses keep sweeping until sunset, then
   refund path (7d timelock, gross restored) returns funds to escrow for
   re-sweep into successor.
3. **Balance migration, user-guided, no operator custody:** app scans old
   pool notes, shows "Move to new pool". Per note pair the app proves an
   emergency exit (outputCount 0) to a **fresh one-time address**, then
   shields into the successor from that address. Two on-chain hops; the
   public amount+timing of exit and re-shield can correlate — mitigate
   with randomized delay, amount splitting into standard denominations
   where possible, and honest UI copy. Never claim unlinkable migration.
   - Automatic where safe: app can queue the whole sequence after one
     passkey unlock and sponsor gas/leaf fees; proofs stay on-device,
     keys never leave the phone, relayer only submits bound proofs.
   - Direct pool-to-pool proof migration (spend old note, mint successor
     note in one proof) is a future circuit; not required for beta and
     must not delay exit-based migration.
4. Old pool stays readable/exitable forever. App keeps scanning it until
   backingTotal is zero; support runbook never tells users old funds expire.

## Remaining weak points (next hunts)

- ASP is a single immutable poster: delay/censorship of approvals only,
  but key loss = deposits stuck pending until refund. Plural ASP or
  approval deadline with permissionless approve-after-delay is a freeze
  decision (G4) — note permissionless approval weakens screening.
- `BatinNames` signature replay across chains/deployments; invalid view
  keys accepted.
- CCTP wrapper owner key = held-funds recovery trust; separate from ASP
  and solver keys (G16), or accept and disclose for capped beta.
- Stellar pool admin/upgrade powers and operator custody: parity audit
  pending (partial worktree); Stellar must meet the same no-admin bar
  before mainnet beta includes it.
- Trusted setup: until ceremony, setup operator could forge proofs.
  Non-upgradeable does not fix that; ceremony + audit are the gates.

## Off-chain / Stellar powers (audit 2026-12-21)

- **Stellar pool: unknown, not "none".** Soroban Rust source is absent
  from this repo, so upgrade/admin/pause/rescue entrypoints are
  unverified. Known: `asp_poster = cctp_relayer = operator` (one
  account), `cctp_shield` is operator-only with no proof, legacy
  depth-20/11-signal, always two leaves, **no emergency exit**.
  Stellar cannot join mainnet beta under the no-admin bar until source +
  deployed WASM hash are audited and exit/sunset parity exists.
- **Solver keys are the biggest off-chain blast radius.** One EVM key is
  ASP poster (several chains), CCTP rescue owner, legacy vault operator,
  escrow sweeper, sponsor. Seed compromise spends solver-received notes
  and redirects shield-address funds pre-shield. Approved user notes
  remain proof-bound and self-submittable. Key separation (G16) and
  removing solver custody from beta routes are launch gates.
- **ASP screening is currently unenforceable**: public approve endpoints
  let depositors self-trigger approval. Either authenticate/screen, or
  disclose approval as delay-only with no screening claim.
- **Data availability can trap recovery**: archives bind roots/leaves
  but not ciphertexts; Stellar RPC retention (~7d) can break approval
  and sync. Archive integrity must bind ciphertexts before beta.
- **Relayer policy is 11-signal only**: emergency-exit (12-signal) txs
  cannot use the standalone relay path yet; self-submit still works.
- **Deploy scripts**: ASP/wrapper-owner/vault-operator all default to
  deployer; leaf-fee/sunset env values need bounds + confirmation print
  before mainnet scripts exist. CI auto-deploys main to production and
  does not test the solver.
- External powers remain: USDC issuer freeze/clawback (verify per chain),
  CCTP attestation, RPC/archive providers, trusted setup until ceremony.
