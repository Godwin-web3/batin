# Batin in-house audit record

**Status: testnet only. Batin has had independent security reviews by
Dave (2026-12-21) and Duke (2026-12-23), plus in-house audits; it has
not had a formal audit by an independent firm.** This record
consolidates (a) in-house security work from 2026-12-21 onward, (b)
Dave's private external review, received 2026-12-21, and (c) Duke's
external review, received 2026-12-23, so every finding has one
severity, one status, and one residual-risk statement. Findings from
both reviews were fixed and merged (Duke's in PR #20, main `6ff8eac`,
2026-12-24; current production testnet main is `b8d0795`, PR #21,
sync/label/background-proving fixes, circuit unchanged). Nothing here
clears mainnet: the gates in
[../mainnet-freeze-checklist.md](../mainnet-freeze-checklist.md), the
trusted-setup ceremony, and the formal independent audit scoped in
[../audit-scope.md](../audit-scope.md) still stand. Dave's re-test of
the merged fixes is still pending.

## How to read this

- **Base for this record:** `feat/multi-asset-pool` at `16ab795`
  (2026-12-21) for the Dave/in-house rows; Duke's rows are judged
  against his review base `86ee0b1` (2026-12-23) and their merge in
  PR #20 (main `6ff8eac`). Current production testnet main: `b8d0795`
  (PR #21, 2026-12-24).
- **Dave's review base:** repo HEAD `806fb90` (2026-12-21), a parallel
  line that does **not** contain the contract-freeze fixes in `7702e2c`.
  Several Dave findings were therefore already fixed on this branch
  before his report arrived; those are marked **Already fixed** and
  still need his re-test on the merged code, not just our word.
- **Fixed** = fix is in `16ab795` ancestry, with the commit named.
- **Open — pending verification** = a fix track was still running when
  this record was written. Updated 2026-12-21 (integration
  `feat/pre-redeploy-integration`): all Dave fix tracks landed and merged
  (commits named per row); Dave re-test on merged code still pending.
- **Open** = no fix landed or in flight that we can point to.
- Severities are the reporter's, with honest bounds kept. A conditional
  severity stays conditional; it is not rounded up or down.
- Dates are 2026-12-21 unless stated. All work below happened that day;
  earlier history is in [../escrow-drain-audit-fix.md](../escrow-drain-audit-fix.md)
  and the freeze checklist.

## Summary

No unauthenticated pool drain and no circuit soundness Critical/High
were found by Dave or Duke, and none are known in-house. Duke's review
(2026-12-23, base `86ee0b1`) found no pool drain and no circuit break;
its one Medium and three Lows are listed below and were fixed and
merged in PR #20 (main `6ff8eac`, 2026-12-24). The serious breaks
found were around the pool, not in it: an escrow fee-drain loop
(proven, fixed), an SDK scan cache that leaks notes across wallets in
multi-wallet processes (proven, fix pending), replayable name-move
signatures (proven on Dave's base, already fixed here), wrapper/ASP
fund lock-in (proven on Dave's base, designed out here by removing the
ASP), and a circuit shape that lets a shield spend a real note and
strand its value on refund (proven, fix pending, must land before the
ceremony freeze because it changes the R1CS).

Known and excluded from Dave's scope, still true: the trusted setup is
single-party (its operator could forge proofs) until the ceremony in
[../trusted-setup-ceremony-plan.md](../trusted-setup-ceremony-plan.md)
runs, and live testnet pools/escrows predate several fixes below —
fixed code is not deployed code until redeploy and re-derivation.

## Dave's findings (private report, 2026-12-21, base `806fb90`)

Top four were confirmed by Dave with executed PoCs on the actual code,
not code reading. #5–#11 were not PoC-confirmed to the same level.
PoC scripts/outputs are held by Dave; he offered to share and to
re-test fixes.

| # | Finding | Severity | Status at `16ab795` | Fix commit / test | Residual risk |
|---|---------|----------|---------------------|-------------------|---------------|
| D1 | SDK scan memo keyed by public `ownerPub` + 32-bit hash, not `viewKey`: second scanner in a multi-wallet/server process gets victim's cached plaintexts incl. `linkSecret` and derived link `spendKey`; reverse order caches `null` and silently hides victim's balance (`scan.ts`) | High (conditional) | **Fixed** (pending Dave re-test) | `6f696c9` — scan memo keyed by viewKey hash, no cross-key negative caching; `packages/sdk/test/dave-sdk.test.ts` two-wallet regression both directions | Single-user browser use unaffected. Any server/relayer/multi-account deployment of the SDK is unsafe until fixed. Memo hash collisions can still hide notes until widened |
| D2 | `BatinNames` move signature has no nonce/chainId/contract: old public signature replays forever, incl. cross-deployment/cross-chain, redirecting future payments to a previously signed destination | Medium-High | **Already fixed** on this branch; Dave's base lacked it. Pending Dave re-test on merged code | `7702e2c` — domain-separated signature (label, chainId, contract, node, per-name nonce, nonce increments on move, on-curve/subgroup checks); SDK `NameDomain`; `packages/contracts/test/BatinNames.t.sol`, `packages/sdk/test/name.test.ts`, regenerated `test-vectors/name-claim.json` | Replay can only target a previously signed destination, never arbitrary — but that bound only matters for names moved before the fix on old deployments. Old `BatinNames` deployments remain replayable; do not reuse them |
| D3 | CCTP wrapper is depositor of record with no wrapper refund: if ASP never approves, receiver funds sit PENDING forever; `rescue` excludes unapproved shields | Medium-High (conditional) | **Already fixed by design removal**; pending verification (`fix/dave-contracts` touching wrapper tests) | `7702e2c` — ASP removed from pool (no poster/pending/approve/refund; shield inserts instantly), wrapper mint-and-hold on bad hook/args (never strands a burn, funds held for rescue). Tests: `CctpShieldWrapper.t.sol`, `BatinPool.t.sol` | The lock-in path is gone because PENDING no longer exists. New residual: wrapper owner can rescue held USDC — an explicit trust point, needs monitoring and a re-issue procedure. Leaf-fee float must stay funded or shields land in `ShieldFailed` hold |
| D4 | Shield-shaped proof (`extAmount > 0`) can also spend a real approved note; pool marks nullifier spent, records PENDING of `extAmount` only; refund returns `extAmount` only, real note value locked, `backingTotal` overstated. Full Groth16 proof verified under committed depth-27 vkey | Medium | **Fixed** (pending Dave re-test) | `f05b470` — circuit enforces `extAmount > 0 ⇒ sumIns = 0` (16,006 constraints, new verifier/artifacts; real binaries in `build/` after integration), SDK builder mirror guard, negative circuit test. Deployed depth-20 pools predate the rule; successor pools carry it (Base Sepolia redeploy 2026-12-21) | Needs the note's spend key — no third-party theft; it is irreversible self-loss plus broken exit/accounting guarantees. **Changes the R1CS: must land before ceremony freeze**, or the ceremony proves the wrong circuit |
| D5 | Escrow sunset lock: recovery re-sweeps into same pool; after `depositsCloseAt`, arriving/refunded USDC has no exit. `ShieldVault` same shape | Medium | **Already fixed** for `EscrowShield`; **open** for `ShieldVault` | `7702e2c` — escrow binds ownerPub+view key, signed `escape()` (chain/escrow/recipient/nonce-bound) opens after sunset or cap-full. `ShieldVault` has no equivalent | `ShieldVault` is operator-trusted testnet code; freeze checklist gate: provably absent from mainnet bundle/config/UI/solver. Until that gate is evidenced, treat as open |
| D6 | Split-sweep fee extraction: fee cap is per-sweep, so 1,000 USDC pays 1 in one sweep vs 20 split as 20×50 | Medium | **Fixed** (pending Dave re-test) | `3058836` — absolute sweeper-fee cap is per rolling 24h window per escrow, split-sweep regression in `EscrowShield.t.sol`; fee-free sweeps always work | Bounded by escrow balances and sweep economics, but it is a direct receiver-value leak to any sweeper. Do not rely on sweeper honesty |
| D7 | SDK archive trust: root authenticates leaves only; ciphertext/nullifier/deposit data unauthenticated, first-write-wins poisoned entry persists; Stellar accepts `rootMatches=null`; duplicate commitment last-write-wins | Medium | **Fixed** (pending Dave re-test) | `6f696c9` — archive conflict handling + trust doc (`docs/archive-trust.md`), duplicate-commitment candidates kept; prior `aac216a` | A poisoned archive can hide notes (availability/privacy), not steal them — scanner still trial-decrypts against commitments. Stellar `rootMatches=null` acceptance is the sharpest edge |
| D8 | SDK object-form addresses accept off-curve/small-subgroup `viewPub` and `ownerPub >= FIELD`: can burn or brute-force a note key. String paths solid | Medium | **Fixed** (pending Dave re-test) | `6f696c9` — object-form address validation (on-curve/subgroup/field bounds) + negative tests in `dave-sdk.test.ts` | Only bites integrators passing address objects; string `batin1` path unaffected. A burned note key is irreversible for that payment |
| D9 | Checkout return URL accepts `javascript://localhost`; `parseCheckoutParams` does no validation | Medium | **Fixed** (pending Dave re-test) | `1352e5b` — checkout return-URL allowlist + parser tests | XSS/open-redirect surface in checkout integrators' pages, not pool funds. Severity depends on where the URL is rendered |
| D10 | `phoneLookupId` is unsalted SHA256 of phone number; phone space enumerable, phone↔address reversal trivial | Medium | **Fixed** (pending Dave re-test) | `1352e5b` — keyed phone directory id; phone registration remains off until SMS exists | Privacy break for anyone who registered a phone number, retroactive for published ids. Rotating the construction orphans old ids — migration needed |
| D11 | Garbage ciphertext can still collect sweep fee while scanner misses the note | Medium (conditional) | **Fixed** (pending Dave re-test) | `3058836` — `Swept` re-emits public blinding; SDK `fetchEscrowSweeps` + scanner commitment-verified recovery, wired into app sync at integration; garbage-ciphertext regression tests | Fee paid for an undiscoverable note: receiver value loss bounded by fee caps, plus a note the receiver cannot find. Related to D7 archive/ciphertext binding |
| D12 | Duplicate commitment — **downgraded to Low by Dave**: nullifier binds leaf index (`joinsplit:79-84`), duplicate leaves spendable separately | Low | **Partly fixed** | `aac216a` — scanner keeps/tries every ciphertext candidate per commitment, memo key includes ciphertext | Remaining: double fee and privacy link only. No fund loss known. Dedicated duplicate-commitment scan regression test still worth adding (noted in escrow-drain doc) |

### Dave's smaller notes (not separately rated)

| Note | Status | Residual risk |
|------|--------|---------------|
| Schnorr auth/tag cross-protocol minting surface | Fixed `1352e5b` — domain separation (pending Dave re-test) | Unknown until domain separation across auth/tag uses is audited |
| PRF wrap short output / rollback | Fixed `1352e5b` — PRF checks (pending Dave re-test) | Backup confidentiality/rollback bounds unknown |
| Solver quote not validated client-side | Fixed `1352e5b` + `5c5e665` — client quote validation incl. assetId binding (pending Dave re-test) | Client may accept a bad quote; bounded by on-chain caps/fees, UX-level loss |
| Stellar invoke signs RPC-returned tx unchecked | Fixed `1352e5b` — assembled-tx verification before signing (pending Dave re-test) | A malicious/compromised RPC could get a different tx signed. Stellar is scoped out of mainnet beta until its gates pass |
| Memo hash collisions can hide notes | Open, part of D1 fix | Availability only; widen with D1 |

### Dave's clean areas

Checked and clean in his review: reentrancy, Merkle frontier (9,661
model insertions), conservation wrap, dummy creation, ASP steal paths,
note encryption, HKDF, claim-link secrets on the honest path. Also
confirmed by him: the paused escrow sweep drain (P1 below) is fixed in
code. Clean here means "no finding in this review", not proof of
absence — scope was contracts + SDK mainly, circuits where they touch
both, at `806fb90`.

His suggested fix order before real funds: D1, D2, D3, D4 (before
ceremony freeze), D5, D6, D7. On this branch D2/D3/D5(escrow) are
already in; the live order is D1, D4, D6, D7, then D8–D11.

## Duke's findings (external review, 2026-12-23, base `86ee0b1`)

Duke reviewed Batin at `86ee0b1` (PR #19 production testnet) and
reported on 2026-12-23: **no pool drain and no circuit break found.**
One Medium and three Lows, all fixed and merged to production testnet
in PR #20 (main `6ff8eac`, 2026-12-24) together with the BatinNames
claim-gas fix and the Base canonical names desk. No finding required a
circuit change, so the ceremony freeze candidate is unchanged. Fix
detail is in the dated subsections below (names registry refresh,
disclosure duplicates and solver polling, B-04 + smaller notes,
claim gas, Base names desk, successor escrow factories).

| # | Finding | Severity | Status | Fix | Residual risk |
|---|---------|----------|--------|-----|---------------|
| B-01 | First-generation `BatinNames` registry could misdirect name payments: official-looking names were not reserved and resolution could point payers at a registry generation that should no longer be trusted | Medium | **Fixed, merged** (PR #20, main `6ff8eac`) | Current-generation registry with reserved official names (`batin`, `support`, `admin`, `official`, `security`, `batinpay`, `batinofficial`, `batinsupport`) unclaimable and resolving empty; canonical registry moved to Base Sepolia `0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e`, first basic name free via the names desk, send-review fingerprint confirmation | Legacy Sei registry remains on-chain but is no longer canonical; clients must resolve on Base only. Paid premium/business names are not yet priced or payable and fail closed |
| B-02 | Selective-disclosure proofs accepted duplicate leaf index / commitment / nullifier entries, so a disclosure could double-count a payment | Low | **Fixed, merged** (PR #20) | Decode/encode/verify reject duplicates with canonicalised numeric identities; viewer totals/list/CSV match by row position; SDK + web regression tests | Disclosure is only as honest as the prover's note set; it proves inclusion, not completeness of income |
| B-03 | Solver `pollQuote` could save or surface a quote whose binding/id did not match the requested claim | Low | **Fixed, merged** (PR #20) | Binding/id validated before saving or `onUpdate`; mismatch rethrown immediately with no quote attached; `SolverClaim` guards the error code; regression tests | Solver remains a trusted, delayable edge service for cross-chain claims; it cannot spend pool notes without the claim secret |
| B-04 | 100k-event sync cap: a pool past 100k events could no longer sync a fresh wallet | Low | **Fixed, merged** (PR #20) | Cap now bounds one untrusted page/payload, not validated totals; paged archive serving/contribution, dense RPC subdivision, per-page validation, root/nullifier/deposit on-chain checks preserved; >100k and 180k regression tests | Archive availability still matters for fresh sync on pruned RPCs (Sei archive seeding, Elysium archive timeout, Stellar archive extend are open operational items, not fund-safety issues) |

Duke's smaller notes (escrow factory generation identification,
Stellar ciphertext-length enforcement unconfirmed in Soroban source,
solver payout evidence) are recorded in the B-04 subsection below;
successor escrow factories were deployed and legacy shield addresses
remain sweepable.

## Prior in-house findings (2026-12-21, before Dave's report)

### Escrow drain audit (`fix/escrow-drain-audit`, detail in ../escrow-drain-audit-fix.md)

| # | Finding | Severity | Status | Fix commit / test | Residual risk |
|---|---------|----------|--------|-------------------|---------------|
| P1 | `EscrowShield.sweep` paid fee immediately, `refund` permissionless while pending: loop sweep→refund collects capped fee every round, receiver note never approved. Proven: 100 USDC escrow, 50 rounds → attacker 50 USDC, receiver halved, pool 0; below 50 USDC continues at 2%/round to dust | Critical | **Fixed**, then surface removed entirely | `1d43a66` (fee held/reserved, `claimFee` only on approval, gross refund after 7-day timelock, reserved fees not re-sweepable; regression in `EscrowShieldSecurity.t.sol`: 50 rounds, attacker 0), follow-up `d1755bf` (SDK pin/ABI, claimFee flow, stop publishing old addresses); `7702e2c` then removed ASP pending/refund altogether (`test_noRefundLoopSurface`) | **Already-derived old escrow addresses still carry vulnerable code** until fixed factories deploy and addresses re-derive; app no longer publishes them, but saved/shared old addresses must not be reused. Sweeper economics changed: fee only on completed shield |
| P2 | Leaf-fee bypass: `shield` charged no leaf fee, shield+approve was free leaf insertion around `leafFeeWei` | Medium | **Fixed** | `1d43a66` — exact leaf-fee charging on shield/sweep/wrapper/vault paths, `BadLeafFee` revert, `LeafFeePaid` event | Wrapper/vault floats must be funded wherever `leafFeeWei > 0` or shields hold for rescue |
| P3 | Pool cap checked raw balance: donations/forced sends/locked leaf fees consumed cap headroom; a donation could block all shields | Medium | **Fixed** | `1d43a66` — `backingTotal[asset]` (pending + unspent approved = what pool owes), cap on backing; invariant fuzz asserts `backing == unspent + pending`, `balance == backing + donated` | Donations are stuck in pool (cannot be unshielded as backing) — accepted, they harm no one |
| P4 | Scanner duplicate-commitment hiding: ciphertexts keyed by commitment, last-write-wins; garbage duplicate hides legitimate note | Medium | **Fixed** (SDK-side) | `aac216a` — every ciphertext candidate kept and tried, memo key includes ciphertext | No dedicated regression test added by that commit; add one before redeploy. See D7/D12 for what remains |

### Contract freeze audit (`7702e2c`, 2026-12-21, verdict NO-GO mainnet as-is)

One commit, branch `fix/contract-freeze-audit`, now in this branch's
ancestry. Checklist detail: freeze checklist, "Contract-freeze audit
2026-12-21" section.

| # | Finding / change | Severity | Status | Fix commit / test | Residual risk |
|---|------------------|----------|--------|-------------------|---------------|
| F1 | ASP poster was a required operator in the money path: approval delay, refusal/outage/key-loss lock-in (same root as D3) | High (design) | **Fixed** — ASP removed end-to-end in pool: no poster/pending/approve/refund, shield inserts instantly with ciphertext; screening moves to edges | `7702e2c`; `BatinPool.t.sol`, `BatinPoolInvariant.t.sol`, `EmergencyExit.t.sol` updated | No screening at deposit: anyone can shield. Compliance/edge screening is an off-chain launch gate, not solved here. Stellar shield remains operator-swept (no Soroban escrow) — Stellar scoped out of mainnet beta |
| F2 | Constructor footguns: unnamed params, unchecked verifier/token, absurd caps/fees/sunset could deploy a broken or trap pool | Medium | **Fixed** | `7702e2c` — named `BatinPool.Params`, nonzero/code-checked verifier+token, levels 2..27 (deploy pins 27), decimals==6, caps sane, min deposit, leafFee ≤ 0.01 ether, sunset 30..730d or 0, constructor `securityNotice`; `DeployMainnet.s.sol` with chain/USDC asserts + immutable readback (**not run**) | Guards bound values, they don't choose them: caps/leaf-fee/sunset values still need Godwin's confirmation with USD basis recorded |
| F3 | Escrow sunset/cap trap (same as D5) | Medium | **Fixed** for `EscrowShield` | `7702e2c` — view-key-bound escrow, signed replay-proof `escape()` after sunset/cap-full; `EscrowShield.t.sol`, `EscrowShieldSecurity.t.sol` | Escape needs the receiver's view key available; lost key = lost escape. `ShieldVault` shape remains (D5) |
| F4 | `BatinNames` replay (same as D2) | Medium-High | **Fixed** | `7702e2c` (see D2) | Old deployments replayable; publish only new generation |
| F5 | CCTP wrapper could revert before mint on bad hook/args, stranding the burn | Medium-High | **Fixed** | `7702e2c` — after domain/caller/recipient checks it never reverts before mint; bad hook mints-and-holds for rescue; `CctpShieldWrapper.t.sol` | Owner-rescue trust + float monitoring (see D3). Mainnet TokenMessenger/Iris values still to verify from Circle docs |
| F6 | SDK pins/ABIs stale vs contracts; escrow derivation truncated instead of validating | Medium | **Fixed** | `7702e2c` — escrow creation code + derivation include view key with range/address validation (throws, never truncates), pool/escrow ABIs regenerated from forge artifacts, callers updated; `packages/sdk/test/escrow.test.ts`, `name.test.ts` | **All shield addresses change**: publish only new-generation addresses, atomically with new factories |
| F7 | Relayer rejected 12-signal freeze txs, so emergency exits were unrelayable | Medium | **Fixed** | `7702e2c` — `packages/relayer/src/policy.ts` accepts 12 signals (`outputCount` 0..2 checked), legacy 11 still accepted | Legacy 11-signal acceptance must be retired when old pools sunset, or it becomes a downgrade path |
| F8 | Core upgradeability / admin powers | High (design) | **Fixed by construction** | `9c9d65e` — non-upgradeable core, deposit sunset, rescue cap, powers+migration doc ([../non-upgradeable-migration.md](../non-upgradeable-migration.md)); `NonUpgradeable.t.sol`. Off-chain/Stellar powers rows `9ef0829` | Non-upgradeable means bugs need redeploy + exit/proof-guided migration; that migration UX is a launch gate, not built proof |

### Multi-asset shared pool (`9fc48f4`, `956d8e2`, `16ab795`, 2026-12-21)

Design change, reviewed as it was built; detail in
[../multi-asset-pool.md](../multi-asset-pool.md). One shared pool per
chain, asset allowlist, per-asset caps/backing, escrow per asset. No
circuit change: private `tokenId` in every commitment, boundary rule
`publicAssetId = 0 ⇒ extAmount = fee = 0`, chain/pool as public inputs
set by contract. Ceremony impact: none.

| # | Risk considered | Severity | Status | Evidence | Residual risk |
|---|-----------------|----------|--------|----------|---------------|
| M1 | Cross-asset note conversion / mixed-asset inputs | Critical if present | **Designed out** | Commitment binds `tokenId`; conservation is same-asset only; `MultiAsset.t.sol`: `test_shieldTransferUnshieldExit_perAsset`, `test_unshieldCannotExceedAssetBacking` | Relies on genesis induction + boundary allowlist; independent audit must re-verify |
| M2 | Fee-on-transfer/rebasing/callback tokens breaking backing | High if allowlisted | **Guarded** | Only 6-decimal stablecoins allowlistable; constructor enforces decimals/code/one-token-per-id; shield checks received balance delta == amount; `test_feeOnTransferAssetRejectedAtShield`, `test_constructorGuards`, `test_unknownAndNativeAssetRejectedEverywhere` | A 6-decimal stablecoin can still freeze/seize at issuer level (cNGN partner-first for exactly this reason; not deployed until issuer talk). Pooled funds share issuer risk |
| M3 | Silent USDC coercion in client/request/checkout/relayer gates | Medium | **Fixed** | `16ab795` — widened gates, relayer fees per asset, no silent coercion, CCTP wrapper pool-asset check; `956d8e2` asset registry + V3 ABIs + per-asset escrow derivation, `packages/sdk/test/assets.test.ts` | Per-asset UI/app wiring was still in flight in sibling worktrees at writing; verify every surface shows the right asset before beta |
| M4 | Junk `tokenId` (999, huge field elements) gaining backing | Medium | **Designed out** | Dummy-only ban + conservation + boundary allowlist (see multi-asset doc) | `tokenId < 256` range check deliberately not added (would force new circuit for id 5); add pre-freeze only if circuit auditor asks |

### Names registry refresh (2026-12-23, branch `fix/names-registry-refresh`)

Current-generation `BatinNames` deployed on Sei Atlantic-2 at
`0x30fFC3e98934ba31Ce386AA9C0DC7aF4158661e6`, tx
`0x48ccb646600141947e4eb40bc9f206992286efe90bcbb85e6cde27bbc69a174e`,
block 291596970. Web config, deployment record, and contracts doc in
this branch point at the refreshed registry and its deploy block.
Reserved official names are unseeded on testnet, cannot be claimed, and
resolve empty; `resolveAuth` also returns empty for them. Residual:
current-format claim verification simulates successfully only between
13m and 14m gas, above the Sei testnet block gas limit, so new claims
need a gas-optimization follow-up before names are promoted. No circuit
change and no production deploy in this branch.

### Disclosure duplicates and solver polling (2026-12-23, branch `fix/duke-disclosure-solver`)

Duke review B-02/B-03 fixed in this stacked branch. Disclosure
decode/encode/verify reject duplicate leaf index, commitment, or nullifier,
canonicalizing numeric identities so leading zeroes cannot evade the check;
verification rejects before chain reads. Viewer totals/list/CSV match checks
by row position, not leaf index. Solver `pollQuote` validates binding/id
before saving or `onUpdate`, rethrows `quote_binding_mismatch` immediately,
and mismatch errors carry no quote for a caller to display; `SolverClaim`
also guards that error code. Regression tests: SDK disclosure duplicate
variants and solver mismatched-paid/different-id polling, web disclosure
row-position totals/CSV. SDK 166/166, web 135/135, typechecks clean. No
circuit change and no production deploy.

### Duke B-04 + smaller notes (2026-12-23, branch `fix/duke-b04-smaller`)

B-04 fixed by paging, not by raising the cap blindly: the 100k bound now
applies to ONE untrusted archive/cache/RPC page or payload. Validated
totals may exceed it — SDK scan/leaves, `PoolEventCache` block-page merge,
dense RPC range subdivision, web log validation, paged archive serving
(`offset`/`limit`, limit hard-capped) with per-page client validation, and
paged archive contribution. Archive-poisoning protections preserved:
per-page bounds/shape/conflict checks, root + nullifier/deposit on-chain
verification before adopting a hint, RPC authoritative on overlap,
conflicts drop/resync, hint-sourced caches never re-contributed. Sparse
leaf indexes prove contiguity from distinct count before allocation.
Regression tests: >100k synthetic scan/leaves/pages, 180k cache merge,
>100k web logs, sparse-leaf refusal. Leaf-fee decision unchanged here:
testnet pools keep leafFeeWei 0; mainnet beta leaf fee remains a deploy
parameter to set before mainnet (spam cost), not a sync fix.

Smaller notes: `PoolEventCache.loadArchive` takes the pool depth (wallet
passes its depth; depth-27 archive root now validates, depth-20 check
against a depth-27 root fails). `claimLinkToSolver` builds with
`wallet.depth`. Solver payout evidence: `verifySolverPayoutEvidence`
checks public-mode ERC-20 Transfer (token/destination/exact amount) or
private-EVM pool `Shielded` log (pool/exact amount) in the payout receipt;
`pollQuote({verifyPayout})` fails closed (`payout_evidence_unverified`,
paid quote never reaches `onUpdate`) and marks
`payoutEvidenceVerified` only after on-chain verification. Web claim
screen verifies on known chains and labels anything else solver-reported.
Stellar payout evidence remains unverified by this EVM check.

Escrow factory identification (read-only): Base Sepolia factories
`0x188F...c3A1` / `0xbE26...f605` and Robinhood `0x6c90...897e` were
deployed 2026-12-21 (deployment records), i.e. the freeze/multi-asset
generation: instant shield, no pending/refund loop, per-24h sweeper-fee
cap — the escrow-drain-fix generation. They predate the 2026-12-22 audit
slice, so they lack `escapeOpen()` headroom/dust escape and in-constructor
tag derivation (explains Duke's 9,710 vs 9,870 byte runtime difference).
Shield addresses from these factories keep working; successor factories
are needed for the headroom/dust escape, published atomically.

Stellar ciphertext: Soroban source is absent from this repo, so whether
the pool enforces ciphertext length on-chain is unconfirmed. Client scan
now skips an oversized (>512B) ciphertext candidate instead of failing
every wallet's sync; a legit note is 113 bytes, so an oversized candidate
can only hide that one note, never move funds. Confirm in Soroban source
before Stellar mainnet scope.

Residual at that point: BatinNames claim-gas optimization (13-14m gas vs
Sei 12.5m block limit), fixed in the next slice below. No circuit change,
no production deploy in this branch.

### BatinNames claim gas (2026-12-24, branch `fix/batinnames-claim-gas`)

Root cause: affine BabyJubJub addition paid two modexp inversions, and a
claim runs five scalar multiplications (view subgroup, auth subgroup
twice, Schnorr s and e). Fix: extended twisted-Edwards coordinates with
unified addition/doubling in Yul over in-place arrays, one inversion per
scalar multiplication, subgroup check without inversion. No check was
removed or weakened: on-curve, non-identity, prime-subgroup, reserved,
domain-separated replay (label/chainId/contract/node/nonce) and
dedicated-auth-key authority are unchanged. Differential fuzz
(`BabyJubJub.t.sol`, 512 runs each) matches the old affine formulas for
add/mul, full-scalar negation/identity, small-order (0,-1) subgroup
rejection and off-curve/out-of-field rejection. Claim gas: 1,190,547 in
forge; live Sei Atlantic-2 claim `gastest1224` used 1,439,532 gas
(tx `0xcacc236ed51b443efdf7ae19dd0df3ec6732f19662bc686dfab05c9ec0b130a5`,
block 291606778), far under the 12.5m block limit. New registry
`0x31d63959a43a2F9d823DCA1DA1B52457a4b1AECF` (deploy tx
`0x434213dc779d32c297a60966dbba1f099a50d1506d9df5f6c09ffdfa39ae3bf6`,
block 291606657, runtime 5,257 B); reserved names verified unseeded,
unclaimable and resolving empty on-chain. Shared-library impact:
EscrowShield creation code changed, SDK `ESCROW_CREATION_CODE_V2` pin
regenerated (8,264 -> 8,519 B), so V2 shield addresses rotate;
successor factories must deploy atomically before publishing new
addresses, old factories/escrows remain sweepable with the old
arithmetic. Legacy V1 escrow pin untouched. `NAMES_BYTECODE` pin
regenerated. No circuit change, no production deploy; production still
points at the old registry until Godwin approves merging the stack.

### Base canonical names registry + names desk (2026-12-24, branch `feat/names-desk-base`)

Godwin approved Base canonical registry, first basic name free, claim
with whatever supported private balance/chain the user holds, no SEI
needed. Current-generation `BatinNames` deployed Base Sepolia
`0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e` (tx
`0x1085123efb9349c4d21ec562e85713e9133af9279b135d08d28653eee7eda89f`,
block 75730474, 1,230,816 gas, runtime 5,257 B); reserved official
names verified unseeded, unclaimable, resolving empty. Config,
resolution, signing domain and send-review fingerprint now read Base
only; legacy Sei registry is recorded but not canonical. Names desk
quote/claim/status API: reserved + confusable-lookalike blocking
(skeleton + trust-word containment/edit distance), signed quotes binding
name/owner/view/auth keys, registry, chain, nonce, price, expiry and
refund address, quote/proof mismatch refusal, first basic name free per
identity (existing-name check on-chain), identity + IP rate limits,
dedicated `BATIN_NAMES_DESK_KEY` role in key-separation health that
fails closed if it duplicates any other role, in-process fencing plus
durable state doc when solver state is configured, idempotent retry via
on-chain record. Live proof: `basedesk1224` claimed via desk key
(tx `0x58d35eb770bc0f813fa28918e5af1d49763a68ae5915d0201ae5069c8cb7b0b9`,
1,190,724 gas) and resolves to the claiming address.

Not proven / residual: premium/short/extra/business names are a paid
class with final pricing deliberately unset (`beta_unpriced`, price
null) and private-payment watching across chains is NOT wired, so paid
claims fail closed (402 awaiting_payment) and no payment is taken;
any-chain paid claiming is therefore not complete. Refund transitions
(taken/expired/failed after payment -> refund_required -> refunded) are
implemented in the tested state machine but cannot trigger until a paid
payment path exists. Free-claim anti-squat is one name per identity plus
rate limits, not proof of personhood; beta invites remain the real gate.
Preview solver state is blocked by design, so preview desk idempotency
is in-process plus on-chain record checks. No circuit change, no
production deploy; production still uses the old Sei registry until
Godwin approves merging the stack.

### Successor escrow factories (2026-12-24, merge of Duke + names stack)

Successor factories deployed before publishing rotated V2 shield
addresses: Base Sepolia asset 2
`0xe631891AFb78EB35d3a3261c07D944B69aA5CBa5`, asset 3
`0x2627bA4E8CeFcC2DDBA44d18aFeB177f500345ee` (block 75833221);
Robinhood testnet asset 3 `0x43c8FDADf76688C46234EF4f70f0aebb07612b77`
(block 168484515). SDK derivation verified against each factory's
on-chain `escrowAddress`. Previous factories remain sweepable: watcher
and wallet derive legacy addresses with
`ESCROW_CREATION_CODE_V2_LEGACY`, the creation code matching the
2026-12-21 factories (verified against factory `escrowAddress`).
Finding during merge preflight: the Slice-D pin (8,264 B) never matched
the deployed 2026-12-21 factories, so shield addresses derived
2026-12-23 to 2026-12-24 under that pin against the old factories match
no factory deploy address; anything sent to such an address is stranded
(testnet only). Do not publish or send to them. New addresses derive
from successor factories only.

## Residual risk, honestly

1. **Reviewed, not formally audited.** Dave (2026-12-21) and Duke
   (2026-12-23) are independent security researchers, not an audit
   firm, and Dave's re-test of the merged fixes is still pending.
   Track A/B formal independent audit of a frozen commit
   ([../audit-scope.md](../audit-scope.md)) has not started, no firm
   engaged. Do not describe Batin as "audited" without that qualifier.
2. **Trusted setup is single-party** until the Phase 2 ceremony runs
   on the final circuit — which must include the D4 fix. Base64
   artifacts must be replaced with real binaries + signed hash
   manifest before mainnet.
3. **Fixed ≠ deployed, for old generations.** Dave's and Duke's fixes
   are merged and live on production testnet (PR #20 main `6ff8eac`,
   PR #21 main `b8d0795`), but old-generation escrow addresses remain
   drainable (P1) and old name deployments replayable (D2) if anyone
   reuses them. New generation only, published atomically with new
   factories; legacy shield addresses stay sweepable, never promoted.
4. **Dave re-test pending.** D1, D4, D6–D11 fixes landed with commits
   + tests and merged, but Dave has not yet re-tested the merged code;
   until he does, treat those rows as fixed-by-us, not verified-by-him.
   D4's circuit rule is in the freeze candidate; any circuit change
   voids the ceremony starting point.
5. **Operator trust remains at edges:** CCTP wrapper rescue owner,
   `ShieldVault` operator (testnet only, must be provably absent from
   mainnet), Stellar operator-swept shield (out of mainnet beta),
   solver/relayer availability. No operator is required in the EVM
   pool money path after F1.
6. **Issuer risk:** allowlisted stablecoins can freeze pooled funds at
   the token contract; multi-asset shares that risk per asset (M2).
7. **Privacy bounds:** view-tag/ciphertext format gives O(pool) scan
   (accept in writing for beta or change pre-freeze); phone lookup
   (D10) and archive poisoning (D7) are privacy/availability breaks
   until fixed; duplicate commitments leak linkage (D12).
8. **Values not chosen:** caps, leaf fee, sunset, contributor count
   for ceremony, EVM-version/fork tests, Poseidon5 pin — open gates in
   the freeze checklist, unchanged by this record.

## Maintenance

Update this file in the same commit that lands a fix: change the row's
status, add the real commit + test name, and note Dave's re-test result
when it happens. A row marked pending verification with no commit is
an open finding, however good the worktree looks.
