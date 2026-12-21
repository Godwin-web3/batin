# Escrow drain audit fix (branch `fix/escrow-drain-audit`, not deployed)

Testnet only, unaudited. From main `302c2df`; nothing merged, pushed, or
deployed. The contract fix is joined on this branch by the scanner fix and
an app/docs pass that stops publishing old escrow addresses (both below).
SDK/solver/web follow-ups are included on this branch; factory/pool
redeploy and re-derivation remain before use. Until fixed factories are
deployed, every already-derived EVM escrow address — standing, fresh, and
rotated alike — still carries the vulnerable code and must not be used.

## Critical: sweep/refund fee drain (proven, then fixed)

Pre-fix, `EscrowShield.sweep` paid the sweeper fee immediately and
`refund(depositId)` was permissionless while the deposit was still pending.
Anyone could loop sweep → refund and collect the capped fee every round
while the receiver's note was never approved.

PoC (Foundry, run against the pre-fix code; regression version kept in
`packages/contracts/test/EscrowShieldSecurity.t.sol`): escrow funded with
100 USDC, attacker loops `sweep(net = gross − 1 USDC cap fee)` → `refund()`
50 times.

- Attacker: **50,000,000** (50 USDC)
- Escrow: **50,000,000** (50 USDC, receiver halved)
- Pool: **0**

Below 50 USDC gross the loop continues at 2%/round toward dust.

### Fix design

- **Fee held, not paid.** `sweep` records `(sweeper, sweptAt, fee)` per
  deposit id and reserves the fee in the escrow (`reservedFees`).
  `claimFee(depositId)` pays the recorded sweeper only once
  `pool.depositState(id) == Approved` (new `BatinPool.depositState` view;
  anyone may trigger, money can only go to the recorded sweeper).
- **Gross refund.** After the refund timelock, `refund` returns the net
  from the pool and forfeits the reserved fee back into the escrow's
  available balance, so the escrow is whole and the loop extracts nothing
  (regression test: 50 rounds, attacker 0, escrow 100 USDC throughout).
- **Reserved fees are not re-sweepable.** Sweeps may only spend
  `availableBalance() = balance − reservedFees`, so one sweep's fee cannot
  be swept (and fee'd) again by the next.
- **Refund timelock.** `REFUND_DELAY = 7 days` from the sweep. The ASP gets
  a real approval window (including a multi-day outage) and a griefer
  cannot keep a deposit permanently pending-and-refunded. After the delay
  anyone may refund; the caller earns nothing.
- **Receiver recovery.** Deliberately no payout to an EVM address: the
  escrow is bound to a Batin `ownerPub`, not an EVM key, so nothing
  on-chain can name a safe payout address, and adding one would create a
  redirection surface. Recovery is the timelocked gross refund-to-escrow
  plus re-sweep (receiver's app or any sweeper) — the claim never leaves
  the ownerPub-bound path and no fee is lost on a failed approval.
- Permissionless sweep and the fee caps (2% of gross, max 1 USDC) are
  unchanged.

Trade-off, honestly: sweepers now front gas (+ leaf fee, below) and wait
for ASP approval to be paid; if approval never comes they lose the gas and
the fee. That is the point — the fee is for a completed shield, not for
submitting one — but sweeper economics/UX must say so.

## Medium: leaf-fee bypass via shield (fixed)

Approval inserts shield leaves, but `shield` charged no leaf fee, so
shield + approve was a free leaf-insertion path around `leafFeeWei`.

- `BatinPool.shield` now charges it exactly: USDC `msg.value ==
  leafFeeWei`; native `msg.value == amount + leafFeeWei`. Wrong value
  reverts `BadLeafFee` (previously `BadMsgValue`). `LeafFeePaid` is
  emitted. Emergency exit still charges nothing (inserts no leaves).
- `EscrowShield.sweep` is payable and forwards `msg.value ==
  pool.leafFeeWei()` to `pool.shield`; the sweeper fronts it like gas.
- `CctpShieldWrapper.execute` forwards `pool.leafFeeWei()` from the
  wrapper's own native float (Circle forwarding sends no value). An empty
  float lands in the existing `ShieldFailed` hold-for-rescue path — the
  float must be funded and monitored wherever `leafFeeWei > 0`.
- `ShieldVault.sweep` is payable; the operator fronts the leaf fee as
  `msg.value`, forwarded verbatim to the pool.

## Medium: pool cap on raw balance (fixed)

The cap check compared the pool's raw token/native balance, so donations,
forced native sends, and locked leaf fees consumed cap headroom (a
donation could block all further shields).

- New `backingTotal[asset]`: pending deposits + unspent approved notes —
  what the pool owes. `shield += amount` (cap checked against backing),
  approve unchanged, `refund -= amount`, `transact`/`emergencyExit -=
  out + fee`. Leaf fees and donations never touch it, so they neither
  consume cap nor can be unshielded as note backing.
- Invariant suite now fuzzes donations and asserts
  `backing == unspent + pending` and `balance == backing + donated`.

## Scanner: duplicate-commitment hiding (fixed, SDK-side)

`packages/sdk/src/scan.ts` keyed note ciphertexts by commitment with
last-write-wins, so a duplicate commitment carrying garbage ciphertext
could hide the legitimate note from the scanner. Fixed on this branch
(`ab79e53`): the scanner keeps **every** ciphertext candidate per
commitment and tries them all, and the open-memo key includes the
ciphertext so a garbage duplicate cannot poison the legitimate trial.
No contract change. That commit added no dedicated regression test, so a
duplicate-commitment scan test is still worth adding before redeploy.

## App/docs: old escrow addresses no longer published (done, copy only)

The app no longer shows, copies, or shares old EVM shield addresses
(standing, fresh, or rotated), and fresh/rotated old addresses cannot be
created in the app: `DepositCard`/`FundingCard` (Receive, Add, Home,
Settings, chain screens) show a paused warning and the backup address
instead, with payment requests and the `batin1` address as the other
receive paths. Copy states plainly that old addresses are vulnerable,
saved/shared ones must not be reused, old payers should be told to stop,
and rotating to another old slot does **not** help — the rotation that
counts is sharing the new address once fixed factories are deployed.
Stellar's shield address is an operator-swept account, not an escrow, so
it is unchanged. The shield hook still registers with the solver watcher,
so arrivals already sent to an old address keep being swept as before;
this only stops new payments being directed there. Landing, public docs
(quickstart/FAQ/index/status/payment-requests/threat-model), README, and
repo docs (architecture, capability matrix, payment-requests,
permissionless-relayer-escrow — whose factory table is now labelled
retired/vulnerable) carry the same warning. No SDK, solver, contract, or
money-flow code changed in this pass, and nothing is deployed: this copy
only takes effect when this branch ships, so old addresses remain
published by the live app until then.

## SDK / app / solver compatibility breaks (follow-up status)

Done on this branch: scanner fix, old-address publishing stopped in
app/docs, SDK creation-code/ABI/shieldValue, solver/web/relayer leaf-fee
values, escrow claimFee + refund-timelock state machine. With
`leafFeeWei = 0` (current testnet pools) value changes are no-ops.

1. **Escrow creation code** regenerated in SDK; every CREATE2 address
   changes. Factories must be redeployed and standing addresses
   re-derived before sharing new addresses. Old addresses remain
   vulnerable and must not be published or reused.
2. **Sweeper flow** implemented in solver: payable sweep, availableBalance,
   claimFee after ASP approval, refund after 7-day delay, legacy fallback.
3. **Shield value** implemented across web/solver/relayer/sponsor lanes,
   reading leafFeeWei from pool. `packages/e2e` scripts still need update
   before a leaf-fee pool.
4. **Pool/escrow ABI** regenerated in SDK (depositState, backingTotal,
   ESCROW_SHIELD_ABI); legacy ABI unchanged for deployed pools.
5. **CCTP wrapper** (outstanding): fund/monitor native float for leaf
   fees; alert on `ShieldFailed` with a leaf-fee cause.
6. **ShieldVault addresses change**; factories must be redeployed and
   registered vault addresses refreshed.
7. **Scanner regression test** (outstanding): duplicate commitment with
   garbage ciphertext must not hide the legitimate note.

## Tests

`forge test` (packages/contracts): **93 passed, 0 failed**, including the
drain regression loop, held-fee/claim/refund-timelock/reserved-fee tests,
shield leaf-fee exactness, donation/leaf-fee cap test, CCTP leaf-fee
float tests, and the invariant suite with donation fuzzing. SDK 116/116, web 67/67, relayer 5/5; solver 94/95 with one pre-existing seeded-slot failure verified on unmodified code.
