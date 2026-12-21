# Depth 27 + anti-spam (phase 1, preview branch)

Status: `feat/depth27-antispam`, preview only. Not merged, not deployed to
production, no new pool deployed. Testnet only, unaudited. The depth-27
proving artifacts in `packages/circuits/build/` come from the repo's
single-operator testnet setup script; mainnet needs the public multi-party
ceremony (Spec §11, docs/trusted-setup-ceremony-plan.md). Deployed testnet
pools stay depth 20 with their own artifacts in
`packages/circuits/legacy-depth20/`. Mainnet readiness, go/no-go gates and
open decisions: docs/mainnet-freeze-checklist.md (NO-GO today).

## Why

A depth-20 pool holds 524,288 two-output transactions. Two dummy (amount 0)
inputs used to prove fine, so a stranger with no deposit could insert two
leaves per transaction for gas only, fill the tree, and lock every note
(every spend inserts outputs, including withdrawals). Even without an
attacker, depth 20 is too small for a successful mainnet pool.

Depth 27 holds 67,108,864 two-output transactions (128x depth 20).
Measured on the build VM (see Benchmarks): proof time and gas rise, but far
less than depth 28+, where the constraint count crosses a proving-size
threshold and low-end phones pay for capacity Batin may never need.
Depth is a per-pool property: circuit, verifier, pool `levels`, SDK witness
depth, and proving artifacts must all match. Existing pools never change
depth; new pools are deployed at 27 and clients cut over per pool.

## Implemented in this phase

1. **Circuit `JoinSplit(27)`** (`packages/circuits/circuits/`): 15,997
   non-linear constraints (depth 20: 12,606), still 11 public inputs.
2. **Dummy-only ban**: when `publicAssetId = 0` (private transfer/claim),
   `sumIns > 0` is enforced in-circuit (`isNone.out * sumInsZero.out === 0`)
   and refused early by the SDK builders. Shield keeps dummy inputs (real
   money enters via `extAmount > 0`, enforced by the pool); unshield already
   needs real inputs by conservation. Legitimate flows are unchanged.
3. **Per-transact leaf fee** (`BatinPool.leafFeeWei`, immutable, constructor
   argument): `transact()` is payable and requires `msg.value == leafFeeWei`
   exactly. The fee is locked in the pool, never paid out, so a spammer
   cannot farm it back. It is a fixed native amount, identical for every
   private transfer, so it leaks neither asset nor amount. Whoever submits
   pays: the user, a relayer, or a sponsor, so normal users can be sponsored
   and claim recipients need no native balance if a relayer submits.
   Deploy-time guidance: set it to at most ~0.001 USD equivalent on that
   chain (deploy scripts read `LEAF_FEE_WEI`, default 0 = off for testnet).
   At 0.001 USD, filling a depth-27 pool costs ~67,000 USD in leaf fees
   alone, before gas and ~67M proofs. Shield is not charged: deposits bring
   real money and enter the tree only through ASP approval.
   Limits, honestly: the fee is immutable, so a large native-price move
   means migration to a new pool, not an owner knob. A dynamic fee needs an
   oracle or governance, both trust additions; that is a deliberate
   non-goal for phase 1. A sponsored lane must rate-limit, or an attacker
   drains the sponsor instead of paying.
4. **SDK depth plumbing**: `LEGACY_TREE_DEPTH = 20`, `MAINNET_TREE_DEPTH = 27`.
   `buildJoinSplit`/`buildStellarJoinSplit` take `depth` (EVM default 27,
   Stellar default 20 until its pool is redeployed); `buildTx` and
   `BatinWallet` take `depth` (wallet default 20, matching deployed pools);
   chain deployment records carry `treeDepth: 20`.
5. **Artifacts**: depth-27 wasm/zkey/vkey regenerated with the testnet
   single-operator setup; `JoinSplitVerifier.sol` regenerated. The real
   depth-27 wasm/zkey are on this branch only as base64 text (see below);
   `packages/circuits/build/joinsplit_final.zkey` and
   `build/main_joinsplit_js/main_joinsplit.wasm` are still the depth-20
   artifacts, beside the depth-27 `build/verification_key.json`. Do not
   trust `build/` by filename until real binaries replace the base64 parts.
   Depth-20
   artifacts preserved in `packages/circuits/legacy-depth20/`; the web build
   keeps serving legacy artifacts to the live testnet app and publishes the
   depth-27 candidate separately for phone benchmarking.
6. **Tests**: circuit dummy-only rejection + leafIndex bound at 2^27, SDK
   depth-27/20 witness shapes, contract leaf-fee exactness/sponsor/locking.

## Designed only, not implemented

### Variable insertion (do not waste leaves on dummy outputs)

Today every spend inserts both output commitments, even a zero padding
output. Inserting only real outputs would roughly halve leaf consumption
for exact payments and claims. It cannot be done safely in this phase:
output amounts are private, so the contract cannot tell a zero output from
a real one. It needs a circuit change, e.g. a public `outputCount` (1 or 2)
or per-output `isZero` flags bound in-circuit
(`isZero[i] = IsZero(outAmount[i])`, public), plus contract insertion of
1 or 2 leaves (`IncrementalMerkleTree._insert` already exists), SDK/event
format changes (leaf indices no longer always even pairs), Stellar pool
parity, and scanner/archive updates. Public output count leaks a little
shape information (exact payment vs change), which needs a privacy review.
Next phase, before the ceremony freeze, because it changes public inputs.

### Emergency exit (withdraw from a full tree)

If the tree fills, normal spends revert `TreeFull`, including unshields,
because they insert outputs. An exit path must insert no leaves. It cannot
reuse the current proof: the contract cannot verify outputs are zero from
commitments alone. Design: a separate exit circuit (or a public mode flag)
proving one real input, `extAmount = -amount + fee`, zero outputs, bound to
recipient/relayer/chain/pool exactly like today; contract `emergencyExit()`
verifies, nullifies, pays out, inserts nothing. It should be usable at any
time (not only when full) so it is tested by real use, and priced with the
same leaf fee = 0 (it creates no leaves). Until this exists, the mitigation
is capacity (depth 27), the leaf fee, and migration triggers below.
This must land before mainnet; a pool without a no-insertion exit is a
lock-in risk even at depth 27.

### Migration triggers

Monitor `nextIndex / 2^levels` per pool. At 50%: deploy the successor pool
(same or deeper), ship client support, announce. At 70%: default new
deposits/shields to the successor; keep old-pool spends/withdrawals open.
At 90%: stop new deposits into the old pool (ASP refuses approvals),
push withdrawals/migration. Never let a pool reach 100% without the
emergency exit live. Migration itself is unshield-to-successor-shield or a
private transfer into a successor-pool note; it must not force public
amount linkage beyond what unshield already reveals.

## User cost and speed

- Proof: depth 27 vs 20 measured below. Godwin's phone (model not yet
  recorded) ran the first bench page at 52.94s / 13.16s / 13.97s, cached
  rerun 14.16s / 14.40s / 15.07s (median 14.40s). That page proved on the
  main thread from artifact URLs, re-fetching/re-reading files each run, so
  it overstates the wallet cost; the bench now runs through the real
  proving worker with artifacts in memory, depth 20 vs 27 interleaved,
  load/witness/prove split. The earlier target (warmed proof under 8s on
  his phone, ideally under 5s) is not met; Godwin accepted ~13s for now on
  2026-12-21 and deeper prover optimisation is deferred. That acceptance is
  a recorded decision, not a pass of the <8s target, and depth 27 is not
  frozen until the design decisions in docs/mainnet-freeze-checklist.md §9
  are recorded.
- Gas: insert path climbs 7 more levels; measured in contract tests below.
  On cheap chains this stays a fraction of a cent; it is not free on
  expensive chains.
- Leaf fee: at most ~0.001 USD per transact if set per guidance, and
  sponsorable. Normal users should feel neither the fee nor the depth.

## Benchmarks

Machine: build VM (shared CPU), Node 24, snarkjs 0.7.4, same transfer
witness shape at each depth, `packages/circuits/scripts/benchmark-depth.ts`,
3 runs each, 2026-12-21:

- Depth 20 proof: median 4,497 ms (runs 4,401 / 4,497 / 6,179).
- Depth 27 proof: median 5,000 ms (runs 4,983 / 5,000 / 5,123), about
  **11% slower** on this VM.
- `insertPair` gas (Foundry, Ethereum schedule, 2nd pair): depth 20
  761,013; depth 27 1,011,906, about **33% more** for the insertion step.
  Whole-transact gas at depth 27 (Foundry full flow): transfer 1,356,752,
  claim 1,356,741, unshield+fee 1,413,083. Proof verification and nullifier
  storage do not change with depth.

Prover optimisation (2026-12-21, preview): the wallet worker now splits
witness/prove with artifacts in memory (no URL re-fetch), warm-up also
compiles the circuit wasm, and `/bench/prove` measures depth 20 vs 27
through that worker (3 interleaved runs each, load/witness/prove split,
plus an optional depth-27 run with ffjavascript threads capped at 4, since
spawning a worker per reported core can thrash low-end phones). VM check
of the split/mem method: depth 20 median 4,331 ms (witness 171 ms, prove
4,149 ms), depth 27 median 5,121 ms (witness 206 ms, prove 4,915 ms);
witness is small, Groth16 prove dominates, and snarkjs has no public API
to cache a parsed proving key, so zkey sections are re-parsed per proof.
Faster-prover options checked and not adopted as default: rapidsnark is
native-only (no browser build); snarkjs-gpu/WebGPU is v0.1, GPL, receives
the witness, and claims no gain near this circuit's ~16k constraints.
Native rapidsnark remains the installed-app path. No delegated proving.

Phone check for Godwin (preview): open `/bench/prove`, enter the phone
model, tap Run benchmark, screenshot the result; then tap "Depth 27,
4 threads" and screenshot that too. Note tab kill or heat.

## Preview push artifact encoding (temporary, clean before merge)

The branch was pushed through a text-only snapshot route that cannot carry
binary files. Depth-27 wasm/zkey therefore travel as base64 text in
`packages/circuits/build/depth27-artifacts/` (with `manifest.json` sha256
pins); `apps/web/scripts/prepare-assets.mjs` decodes and hash-verifies them
at build time. Legacy depth-20 binaries are not re-pushed: they are
byte-identical to the artifacts already on main, and prepare-assets falls
back to those with pinned-hash checks. Before merging to main: push the real
binaries with a normal git push, delete `depth27-artifacts/`, and remove the
decode/fallback paths from prepare-assets.
