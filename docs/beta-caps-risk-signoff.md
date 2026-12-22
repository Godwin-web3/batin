# Mainnet private-beta caps: what is hard, what is app-level, sign-off

Written 2026-12-22 (audit Slice D). Testnet only today; this records the
risk decision for the planned mainnet private beta (Base + Robinhood
first, 10–25 invites) so nobody mistakes an app-level cap for a contract
guarantee. Nothing here authorizes a deploy.

## Contract-enforced (immutable at deploy, asserted by DeployMainnet)

`packages/contracts/script/DeployMainnet.s.sol` refuses to broadcast
outside these ranges; `BatinPool` constructor enforces them forever:

| Cap | Value | Enforcement |
|---|---|---|
| Pool cap per chain | ≤ $2,500 (`poolCap`) | Hard. Backing-based; shields revert past it. Donations don't consume it. |
| Per-shield deposit | ≤ $50 (`maxDeposit`) | Hard per shield transaction. |
| Minimum deposit | exactly $1 (`minDeposit`) | Hard. Dust shields revert; escrow dust escapes instead. |
| Deposit sunset | 80–100 days out (90-day beta) | Hard. Shields stop; transact/emergency exit never stop. |
| Leaf fee | nonzero, ≤ per-chain cap (~$0.001) | Hard, immutable. |
| Escrow sweeper fee | ≤ $1 and ≤2% of gross, per rolling 24h | Hard in `EscrowShield`. |
| Asset allowlist | one 6dp stablecoin per pool generation | Hard, constructor-only. No admin key, no upgrade path. |

The pool cap is the real blast-radius bound: worst case loss per chain
is bounded by $2,500 of backing plus solver/relay floats, whatever the
app layer does wrong.

## App-level only (NOT contract-enforced) — the risk being signed off

| Intended cap | Where it lives | How it can be exceeded |
|---|---|---|
| $100 per user | Invite list (10–25 people), operator monitoring, client UX | One person, many wallets/seeds. The contract cannot see users. A determined invitee can shield $50 repeatedly until the pool cap. |
| $50 per transaction | `maxDeposit` caps each *shield*; solver quote max; client amount checks | Private transfers/unshields combine notes: two $50 notes spend as one $100+ transfer. The circuit conserves value, it does not cap transfer size. |
| $1 minimum exit drill | Onboarding flow | Social/process control only. |
| Solver lane limits | Quote min/max env, inventory floats | Solver compromise spends its float; bounded by float size, not by pool caps. |

Consequences accepted by signing:

1. Per-user and per-transfer caps are **detective, not preventive**.
   Monitoring (pool fill rate, backing vs cap in `/api/status`, solver
   ledger) is the control; response is sunset/successor pool, not
   clawback. Notes already shielded remain exitable forever.
2. The $2,500 pool cap + 90-day sunset + small floats are the actual
   loss bound. If that bound is not acceptable, the beta does not
   launch — app caps cannot substitute.
3. Raising any hard cap means a successor pool generation + migration
   via exit/re-shield. There is no admin knob to turn mid-beta, by
   design.

## Sign-off

- [ ] Godwin: I understand $100/user and $50/tx are app-level only,
      the hard bound is the $2,500/chain pool cap, and I accept that
      for the private beta. Date: ______
- [ ] Caps recorded with USD basis + leaf-fee native amounts per chain
      in the deployment record at deploy time.
- [ ] Monitoring checked: pool backing/cap visible, alert threshold
      set (suggest 80% of poolCap), solver floats capped.
