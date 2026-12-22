# Trusted-setup ceremony plan (mainnet)

Status: **plan only. No ceremony has run.** Freeze candidate: main `be1be5d` (2026-12-22), pending 2-3 more audit reports; any circuit fix restarts freeze. Testnet keys come from the
single-party hackathon/testnet setup in
`packages/circuits/setup/TRANSCRIPT.md`; whoever ran it could have kept the
toxic waste and could forge proofs. Testnet only, unaudited, not for real
funds. This plan implements Spec v2.1 §11 for the mainnet candidate and is
gate G11 in [mainnet-freeze-checklist.md](mainnet-freeze-checklist.md).
Nothing here may be quoted as a completed ceremony, an audit, or a launch
approval.

## Why, in one paragraph

Batin uses Groth16 over BN254 (circom 2.1.9, snarkjs 0.7.4). Groth16 needs
a circuit-specific trusted setup: if every participant's secret randomness
("toxic waste") were known to one party, that party could forge proofs —
for example spend notes that do not exist and drain a pool. A multi-party
ceremony makes forgery require collusion or compromise of **every**
contributor. One honest contributor who destroys their secret is enough;
the ceremony's job is to make "at least one honest, independent
contributor" overwhelmingly likely and publicly checkable.

## Scope: what gets a ceremony

- One Phase 2 per frozen circuit. Today that is the join-split circuit
  (`JoinSplit(27)`, 16,006 constraints, 12 public inputs incl. outputCount, dummy-only ban + shield-dummy rule (extAmount>0 => sumIns=0); recount at freeze)
  **after** the emergency-exit and variable-insertion decisions land
  (freeze checklist D2/G2/G3), because both change public inputs. If the
  emergency exit is a separate circuit, it gets its own Phase 2 from the
  same Phase 1. If it is a mode flag in the join-split circuit, there is
  one Phase 2 for the combined circuit.
- The same final zkey/vkey serves EVM pools (generated Solidity verifier)
  and the Stellar Soroban pool (BN254 host functions), as on testnet —
  provided the Stellar pool is redeployed at the same depth with the
  ceremony verification key. A different depth or statement is a different
  circuit and a different ceremony.
- Any circuit change after the ceremony — bug fix, constraint change,
  public-input change, depth change — invalidates the ceremony for the new
  circuit. New Phase 2, new verifier, new pool. There is no patch path.

## Preconditions (all must hold before Phase 2 starts)

1. **Circuit freeze** (G9): commit hash named; reproducible build on a
   clean machine produces the published `r1cs` and `wasm` sha256 hashes;
   constraint count, public-input list/order, and circom/snarkjs versions
   recorded. Contributors verify they are contributing to *this* circuit,
   identified by its r1cs hash and snarkjs circuit hash, not by a filename.
2. **Circuit audit passed** (G10) on the frozen circuit, critical/high
   findings fixed and re-reviewed. Running a ceremony on an unaudited
   circuit risks ceremonialising a bug and paying for it twice.
3. **Artifact hygiene**: done for the testnet sets — real binaries in
   the repo, base64 preview artifacts and decode/fallback paths deleted,
   `packages/circuits/build/` containing exactly the depth-27 set and
   `legacy-depth20/` the depth-20 set, both hash-pinned in
   prepare-assets. The ceremony set must land the same way, with a
   signed hash manifest, before anyone hashes anything for the
   transcript.
4. **People and schedule named** (D8): coordinator, contributor list,
   verifiers, beacon round, contribution windows, replacement rules.
   Published before the first contribution, so the participant set cannot
   be quietly swapped afterwards.
5. **Tooling pinned**: snarkjs version, Node version, and the exact
   commands below, rehearsed end-to-end on a throwaway circuit (a full
   dry-run ceremony whose keys are then destroyed and never deployed).

## Phase 1: Powers of Tau (reuse, do not rerun)

- Use the **Perpetual Powers of Tau** (Hermez) final ptau file, as Spec
  §11 requires — not the local single-party 2^15 ptau the testnet setup
  used. Phase 1 is circuit-independent; reusing the public ceremony
  inherits its contributor set.
- Power must exceed the frozen circuit's constraint count: depth-27
  join-split is 16,006 constraints, so 2^15 = 32,768 suffices for it alone;
  if the emergency-exit circuit or variable insertion pushes any circuit
  past the chosen power, move up a power. Record the arithmetic in the
  transcript; do not assume.
- Before use: download from at least two independent mirrors, check the
  file's **blake2b hash against the published Perpetual Powers of Tau hash
  list**, and run `snarkjs powersoftau verify` on the prepared file.
  Record source URLs, file name, size, blake2b and sha256 hashes, and the
  verify output in the transcript. A hash mismatch stops the ceremony.
- `snarkjs powersoftau prepare phase2` produces the Phase 2 input. That
  prepared file's hash is recorded and is the same for every circuit in
  scope.

## Phase 2: per-circuit contributions

Roles (no person holds two roles that would let them fake the result):

- **Coordinator**: publishes the schedule and hashes, sequences
  contributions, verifies each step, maintains the transcript. The
  coordinator's own contribution, if any, counts as one contributor among
  many and is never load-bearing alone.
- **Contributors**: at least **10 independent** contributors (Spec §11
  target, treated here as a floor). Independent means: not all Batin team,
  not all on Batin-controlled machines, diverse operating systems,
  hardware, and geographies where practical. Public identities preferred;
  pseudonymous contributors are acceptable if their contribution hash and
  attestation are published and the set as a whole is credibly diverse.
  Godwin decides the list (D8); the list is published before starting.
- **Verifiers**: at least two people who did not coordinate, who
  independently re-verify the full chain from the transcript alone.
- **Beacon**: a drand round number committed publicly **in advance**
  (Spec §11), far enough ahead that nobody can know or influence its
  output during contributions.

Sequence per circuit (commands are the snarkjs 0.7.4 forms already used by
`packages/circuits/setup/run-setup.sh`; entropy handling differs as noted):

```sh
# 0. Initial zkey from frozen r1cs + prepared Phase 1 (coordinator)
snarkjs groth16 setup main_joinsplit.r1cs pot_final.ptau js_0000.zkey
#    publish sha256(js_0000.zkey), sha256(r1cs), circuit hash

# 1..N. Each contributor, on their own machine, in published order:
snarkjs zkey verify main_joinsplit.r1cs pot_final.ptau js_<i-1>.zkey
snarkjs zkey contribute js_<i-1>.zkey js_<i>.zkey --name="<contributor>"
#    entropy typed/generated locally, never sent anywhere, never reused;
#    publish sha256(js_<i>.zkey) + the contribution hash snarkjs prints

# After the last contributor, anyone can check the chain so far:
snarkjs zkey verify main_joinsplit.r1cs pot_final.ptau js_<N>.zkey

# Final beacon (coordinator, after the committed drand round lands):
snarkjs zkey beacon js_<N>.zkey joinsplit_final.zkey <drand-output-hex> 10 \
  -n="batin phase2 beacon (mainnet)"
snarkjs zkey verify main_joinsplit.r1cs pot_final.ptau joinsplit_final.zkey

# Exports:
snarkjs zkey export verificationkey joinsplit_final.zkey verification_key.json
snarkjs zkey export solidityverifier joinsplit_final.zkey JoinSplitVerifier.sol
```

Rules for every contribution:

- **Verify before contributing**: each contributor runs `zkey verify` on
  the file they received and checks its sha256 against the transcript. A
  mismatch stops the sequence; nobody contributes on top of an unverified
  file.
- **Entropy is local and destroyed**: generated on the contributor's
  machine (OS CSPRNG plus, optionally, their own additional randomness),
  never transmitted, never written to shared storage, and deleted with any
  intermediate files after contributing. Each contributor publishes a
  short attestation: machine/OS, that entropy was generated locally and
  destroyed, and their contribution hash. Attestations cannot be proven —
  that is exactly why the set must be large and independent.
- **No reuse**: entropy, machines images, or contribution files are never
  reused across contributors or across circuits. The testnet beacon value
  (`0102…1e1f`) and testnet keys must never appear in the mainnet ceremony.
- **Windows and replacements**: each contributor has a published window
  (proposed: 48 hours). A missed window moves to a named alternate; the
  sequence never waits indefinitely and never silently drops below 10
  independent contributors. Every skip/replacement is recorded in the
  transcript with its reason.
- **Transfer integrity**: zkey files move over authenticated channels and
  are hash-checked at both ends; the transcript hash is the source of
  truth, not the channel.
- **Abort conditions**: hash mismatch, verify failure, beacon round
  missed or disputed, contributor set falling below the floor, or a
  circuit change. Aborting and restarting Phase 2 is cheap compared to
  deploying a doubtful verifier; the transcript records aborts too.

## Verification (independent, from the transcript alone)

Before any deployment, the named verifiers each, on their own machines:

1. Rebuild the circuit from the freeze commit and confirm `r1cs`/`wasm`
   hashes match the transcript.
2. Check the Phase 1 file's blake2b hash against the published list and
   run `snarkjs powersoftau verify`.
3. Walk the contribution chain: every intermediate zkey hash matches the
   transcript, `snarkjs zkey verify` passes on the final zkey, and each
   contribution hash in the transcript matches what verification reports.
4. Confirm the beacon input is the output of the pre-committed drand
   round, applied after the last contribution.
5. Export the verification key and Solidity verifier themselves and diff
   against the published files byte-for-byte (allowing only the documented
   header comment).
6. Make a proof with the final zkey and verify it off-chain and against a
   locally deployed verifier; confirm a proof made with the old testnet
   keys fails.

Verification results are signed/published by each verifier. "The
coordinator verified it" does not pass G11.

## Artifact manifest and distribution

The transcript publishes, for every artifact, name, byte size, and sha256
(plus blake2b where the source ecosystem uses it):

- Frozen circuit sources (commit hash), `r1cs`, `wasm`, circuit hash.
- Phase 1 file (name, source, blake2b, sha256) and prepared Phase 2 input.
- Every intermediate zkey hash and contribution hash, in order, with
  contributor attestations.
- Beacon round, output, iteration count.
- Final zkey, `verification_key.json`, `JoinSplitVerifier.sol` (and the
  Stellar verification-key encoding), each with hashes.
- Verifier/pool deployment records once deployed (G13): addresses,
  constructor arguments, deploy txs, source-verification links.

Distribution rules: proving artifacts (wasm/zkey) are served as real
binaries from at least two locations; the app and SDK pin the ceremony
sha256 hashes in code/config and **refuse** artifacts that do not match,
exactly as the testnet app pins hashes today; the manifest is committed to
the repo and signed by the coordinator and at least one verifier. A
hash-pin update is a reviewed change naming the new transcript, never a
silent config edit.

## Verifier deployment

1. Deploy the exported verifier unmodified (documented header comment
   only; the GPL-3.0 snarkjs header stays). Any hand-edit to verifier
   constants is a fail — regenerate instead.
2. Verify deployed bytecode/constants against the exported source and the
   final vkey; publish source verification (explorer/Sourcify) links.
3. Deploy the pool with the deployment-freeze constructor arguments (no
   ASP poster — deposits insert instantly; leaf fee, per-asset caps/mins,
   token addresses, depth 27, sunset) and record them; constructor
   arguments are immutable, so a wrong argument means redeploy, not repair.
4. Prove the live path before announcing: instant shield → private
   transfer → claim link → unshield → emergency exit → escrow sweep/escape,
   with ceremony keys, on the target chain (or its public testnet
   with the same verifier first), txs recorded in `deployments/`.
5. Confirm old-key proofs fail against the new verifier and new-key proofs
   fail against old pools, so clients cannot be confused between pools.

## Timeline shape (proposed, for D8)

Dry-run ceremony → publish participant list, schedule, beacon round →
contribution windows (10+ contributors, ~2–3 weeks at 48 h windows with
slack) → beacon → independent verification (~1 week) → manifest signing →
verifier/pool deployment and live-path proof. The ceremony is not on the
critical path until circuit audit passes; scheduling it earlier only
creates pressure to skip gates.

## What this plan does not claim

That any contributor has agreed, that a beacon round has been chosen, that
the circuit is final, or that mainnet is approved. Those are decisions and
events recorded in the freeze checklist (§8–§9) when they actually happen.
