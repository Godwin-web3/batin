# Emergency exit + variable insertion

Status: merged to main 2026-12-21; artifacts are real binaries
(depth-27 in `packages/circuits/build/`, depth-20 in `legacy-depth20/`).
No new pool deployed. Exit UI built 2026-12-21 on branch
`fix/phaseb-exit-ui` (preview only, not live): More / Settings / Withdraw
→ Emergency exit. It proves on-device and self-submits from the user's
backup address (fee 0, no ASP, no solver, no relayer), with a $1 drill
and an Exit-max sweep. On today's legacy pools that is a plain
self-submitted unshield and the screen says so; the moment a wallet is
opened with `variableOutputs: true` against a 12-input pool, an exact
exit routes to `emergencyExit()` automatically (engine checks
`poolFunctionName(tx)` against the expected route before submitting,
and reads `leafFeeWei` for the transact path). Stellar has no exit path
yet and the screen says that too. Testnet only, unaudited. Proving artifacts
come from the repo's single-operator testnet setup (phase-1 ptau reused from
the depth-27 setup, fresh single-party phase 2); mainnet needs the public
multi-party ceremony (Spec §11). Deployed testnet pools are unchanged: depth
20, legacy 11-input circuit, both outputs always inserted, **no emergency
exit**. Everything below applies to new pools only.

This implements the two items `docs/depth27-antispam.md` left as designed
only, before the ceremony freeze, because both change public inputs.

## One mechanism: public `outputCount`

The circuit gains a 12th public input, `outputCount ∈ {0, 1, 2}`: how many
of the two output commitments the pool inserts as leaves. Constraints
(+5 non-linear, 16,002 total at depth 27):

- `outputCount·(outputCount−1)·(outputCount−2) = 0`
- `(outputCount−1)(outputCount−2)·outAmount[0] = 0` — count 0 forces output 0 zero
- `(2−outputCount)·outAmount[1] = 0` — count < 2 forces output 1 zero

Outputs past the count are proven zero-amount, so the pool can skip
inserting them and value cannot hide in a skipped leaf. Inserted outputs
**may** be zero (padding), so the uniform two-leaf shape remains available.
Real outputs must sit in the inserted prefix (output 0 first); the SDK
planners already order outputs that way (payment/change, change/dummy).

Why not a separate exit circuit? One circuit means one ceremony, one
verifier, one artifact set, and exit proofs cost the same ~13s phone proof
Godwin already accepted for depth 27. A dedicated 1-input exit circuit would
prove faster but doubles ceremony/verifier/SDK surface for a path whose whole
job is to exist and be exercised. The mode-flag design from the depth-27 doc
is what shipped, generalised to counts 0/1/2.

## Emergency exit (count 0)

`BatinPool.emergencyExit(proof, args, ext)`:

- Requires `outputCount = 0`, public asset 1/2, `extAmount < 0`, non-zero
  recipient; relayer/fee rules identical to `transact`. By conservation +
  the dummy-only ban, count 0 can only balance as a withdrawal of real
  inputs: `amount + fee = sumIns` exactly. No change output exists.
- Inserts **no leaves**, so it works from a completely full tree. This is
  the lock-in fix: even if depth 27 fills, every note can still leave.
- **No leaf fee** (`msg.value` must be 0): it creates no leaves, and taxing
  escape from a full tree would be wrong. The in-note relayer fee still
  works, so a recipient with no native balance can be exited by a relayer;
  the proof binds recipient/relayer/amount/asset/chain/pool, so a copied
  exit proof can only pay the bound recipient.
- Usable at any time, not only when full. Exact unshields (no change) route
  here automatically in the SDK, so the path is exercised by ordinary use
  and costs one leaf less than before.
- Spends at most two notes per exit (circuit input count). Exiting more
  notes means repeated exits; there is no batch exit.
- Emits `EmergencyExit` plus the usual `Unshield` (same fields), so existing
  activity/indexer handling of withdrawals keeps working.
- `transact` rejects count 0 and `emergencyExit` rejects count > 0: the two
  paths are unambiguous, and nobody can dodge the leaf fee for a
  leaf-inserting tx or pay it for an exit.

SDK: `planExit` (sweep up to two notes, amount = total − fee),
`BatinWallet.emergencyExit`, exact `planUnshield` returns kind `"exit"`,
`poolFunctionName`/`poolAbiFor` route submission. The web exit UI is
gated on pool generation (`wallet.variableOutputs`, rules in
`apps/web/lib/wallet/exit.ts`): legacy pools get the honest
self-submitted-unshield exit today; 12-input pools get `emergencyExit()`
with no further UI work.

## Variable insertion (count 1)

- Shield: count 1 (funded note only). The shield amount is public, so the
  shape leaks nothing new. Approval inserts per-deposit counts; the count is
  bound into the deposit's `commitmentsHash` and announced in a new
  `DepositOutputCount` event (`DepositPending` shape unchanged for legacy
  scanners). The ASP cannot change a deposit's count at approval.
- Unshield with change: count 1 (change note only).
- Private transfer/claim: **padded to 2 by default** (see privacy review).
  `padOutputs: false` opts into count 1 for exact payments/claims.
- Tree: `IncrementalMerkleTree._insertLeaves` inserts 1..n leaves at any
  starting index (odd included) with one root update, via a level-by-level
  frontier merge. After a count-1 insert the next index is odd, where the
  old `_insertPair` would have reverted; batch approval uses the same path.
  Fuzz-tested against sequential single inserts and a naive full-tree root.
- Leaf indices are no longer even pairs. Scanners must use each
  `NewCommitment` event's `leafIndex` (the SDK scanner already does);
  anything assuming pair alignment (archive builders, indexers) must be
  checked before a 12-input pool launches. `DepositApproved.firstLeafIndex`
  plus the count gives each deposit's leaves.

Leaf saving: every shield and every change-unshield saves one leaf, exact
unshields save two, exact private payments/claims save one only if the user
opts out of padding. At depth 27 capacity is not the binding constraint;
the saving mainly buys time against dust-recycling and delays migration.

## Privacy review: does outputCount leak?

Yes, one shape bit, and the design contains it rather than denying it:

- The count is public in the proof **and** observable anyway from
  `nextIndex`/events, so making it a public input leaks nothing beyond what
  variable insertion itself reveals. The real question is variable vs
  always-two.
- Count 1 on a private transfer says the payment consumed the input note(s)
  exactly (no change). Count 1 on a claim says the link note was swept
  whole. Amounts, asset, sender-note linkage stay hidden, but exact-spend
  shape plus timing/relayer metadata narrows anonymity sets, and a
  distinctive count pattern can fingerprint a wallet across txs.
- Mitigation shipped: SDK pads private transfers/claims to count 2 by
  default, preserving today's uniform shape; unpadding is an explicit
  opt-in. Shield/unshield/exit amounts are already public; the only new bit
  there is change-existence on unshield, which the public amount already
  anchors most of. Exit vs unshield is not a new distinction: both publish
  recipient, asset and amount.
- Residual: if most wallets pad and a few don't, unpadded txs stand out —
  that is the opt-in user's trade-off, documented in the SDK. If a future
  mainnet policy wants uniformity enforced, the pool could require count 2
  for `publicAssetId = 0`; that is a one-line contract check, deliberately
  not imposed now so the leaf saving stays available.
- The leaf fee is unchanged (fixed native amount per `transact`), so it
  still leaks neither asset nor amount. Exit paying no leaf fee does reveal
  "this withdrawal had no change" — already implied by count 0 itself.

## Stellar compatibility

Not implemented on Stellar, deliberately. The deployed Soroban pool verifies
the legacy 11-input circuit at depth 20 and always inserts both outputs; it
has no no-insertion exit, so a full Stellar tree would still lock notes
(capacity + migration are the only mitigations there today). The SDK Stellar
builder therefore keeps emitting exactly 11 signals. Parity is a redeploy:
12-input verifier, `outputCount` in transact/shield/approve, an
`emergencyExit` entrypoint, and event/archive handling for non-pair leaf
indices — to be done together with Stellar's depth-27 redeploy, not as a
separate migration. Cross-chain flows that shield on EVM are unaffected
(legacy mode by default).

## Compatibility and freeze decision

- New pools only. Circuit, verifier, pool, SDK mode and artifacts must all
  match, exactly like depth: legacy pools keep the 11-input artifacts in
  `packages/circuits/legacy-depth20/` and the legacy ABI
  (`BATIN_POOL_ABI`); new pools use `BATIN_POOL_ABI_V2` and
  `variableOutputs: true`. Submitters route via `poolAbiFor` +
  `poolFunctionName`; mixing generations reverts on selector mismatch.
- EscrowShield/CctpShieldWrapper `TxArgs` mirrors updated for new-pool
  deployments; deployed wrappers keep targeting legacy pools.
- **Freeze decision for Godwin:** this 12-input circuit is the ceremony
  candidate. Freezing means: depth 27, outputCount semantics above, padding
  default on, no enforced count-2 rule for private txs, Stellar parity at
  its redeploy. Anything else that changes public inputs must land before
  the ceremony or wait for a successor pool.
- Artifacts are real binaries with sha256 pins in prepare-assets (see
  depth-27 doc): depth-27 wasm `02029451…`, zkey `e6067420…`; the earlier
  base64 preview encoding is removed.

## Gas and proof time (measured, Foundry/VM)

Full-flow gas at depth 27: transfer (count 2) 1,389,966; claim (count 1)
1,382,864 — one leaf barely changes insertion gas, the climb dominates.
Partial unshield (count 1) 1,397,467. Emergency exit 427,007 (USDC+fee) /
405,594 (SEI): no insertion, so roughly a third of an unshield. Approve of
two count-1 shields: 1,572,062. VM proof time unchanged within noise
(16,002 vs 15,997 constraints); phone re-benchmark on the preview bench page
still required.

## Tests

- Circuit: lifecycle shield(1)/transfer(2)/claim(1)/unshield(1)/exit(0)
  prove+verify; skipped-output value, count ∉ {0,1,2}, private count 0
  rejected; padded count 2 accepted; tampering any of 12 signals breaks
  proofs.
- Contract (real proofs): full flow with variable counts and exact exits,
  double-exit, wrong recipient/amount/asset/fee/count, transact↔exit shape
  rejection, no leaf fee on exit even on a leaf-fee pool, approve count
  binding.
- Contract (mock verifier, depth-2 tree): fill the tree, transact/approve
  revert `TreeFull`, pending refund still works, exit pays recipient +
  relayer fee inserting nothing, double-exit reverts, second note exits.
- Tree fuzz: random 1–3-leaf batches at odd/even starts match sequential
  inserts and the naive root.
- Invariant handler now shields/approves/transacts/exits with variable
  counts; ghost leaf count tracks `nextIndex`.
- SDK: planner policy, exit sweep, 11 vs 12 signal shapes, JSON round-trip,
  ABI/function routing.

## Risks / blockers

- No 12-input pool is deployed; exit is proven in tests, not live. First
  deployment must re-run the full flow on testnet with proof txs before any
  user funds (testnet) rely on it.
- Archive/indexer pair assumptions outside the SDK scanner are not audited
  here; check before launching a 12-input pool.
- Phone proof time should be re-benchmarked on the preview bench page
  (16,002 vs 15,997 constraints; expected unchanged ~13s, but measure).
- Mainnet still needs the ceremony, audit, ASP pluralisation/ragequit and
  the rest of the depth-27 doc's list. This branch is not mainnet-ready.
