# Audit scope (mainnet)

Status: **scope only. No audit has started, no firm has been engaged, and
nothing in this document is an audit result.** Batin is testnet only and
unaudited; the trusted setup is single-party and its operator could forge
proofs. Written 2026-12-21 for gates G10/G14 in
[mainnet-freeze-checklist.md](mainnet-freeze-checklist.md). Threat model:
[threat-model.md](threat-model.md). Ceremony:
[trusted-setup-ceremony-plan.md](trusted-setup-ceremony-plan.md).

## How the audit is commissioned

- **Freeze first.** The auditor receives a named code-freeze commit (and,
  for the circuit, the circuit-freeze commit) with lockfiles, build
  instructions that work on a clean machine, this scope, the spec
  (Spec v2.1), the threat model, and the deployment records. Auditing a
  moving branch is a fail; fixes land as a separate diff for re-review.
- **Two tracks, order matters.** Track A (circuits + contracts + Stellar
  pool) gates the ceremony: Phase 2 must not run on an unaudited circuit.
  Track B (SDK, app, solver, relayer, ASP service, escrow operations,
  infrastructure) gates launch and can run in parallel with the ceremony.
  One firm may do both; the reports and freeze commits stay separate.
- **Independence and publication.** The auditor must not be a Batin
  contributor. Report publication (full or summary) is decided before
  engagement (D9); either way, critical/high findings, their fixes, and
  the diff re-audit result are recorded in the freeze record. A private
  "all clear" with no findings list does not pass G10/G14.
- **Severity bar.** Critical/high = fund loss, fund lock-in, proof forgery,
  privacy break of private transfers, or a trusted party exceeding its
  stated powers. All critical/high findings must be fixed and re-reviewed
  before the relevant gate passes. Medium findings need a fix or a written
  risk acceptance by Godwin in the freeze record.
- **Methods expected, not just reading:** build and run the code, negative
  circuit tests, Foundry unit + invariant/fuzz tests, adversarial race
  tests (Spec R1–R5), live testnet end-to-end proofs per lane, dependency
  and supply-chain review. Static-only review does not pass.
- **Out of scope unless D-decisions add it:** token launch (none exists),
  local-currency off-ramp partners, WalletConnect, shared anonymity pool
  anchoring (in scope only if D1 chooses it — then it is the deepest part
  of Track A), legal/compliance opinion (G8, separate reviewer).

## Track A — circuits, contracts, Stellar pool

### A1. Circuits (`packages/circuits/circuits/`)

Files: `joinsplit.circom`, `merkle.circom`, `lib.circom`,
`main_joinsplit.circom`, plus the emergency-exit circuit/mode and variable
insertion if D2 builds them. Toolchain: circom 2.1.9, snarkjs 0.7.4,
circomlib via the single `lib.circom` seam (GPL-3.0; licence decision D15).

Verify, at minimum:

- Conservation and ranges: amounts/fee `< 2^96`, `|extAmount| < 2^96`,
  no field wraparound; one private `tokenId` across all four notes;
  public-asset rule (`publicAssetId = 0 ⇒ extAmount = fee = 0`; otherwise
  `tokenId = publicAssetId`).
- Dummy-only ban: `publicAssetId = 0 ⇒ in0 + in1 > 0`, with no bypass via
  shield/unshield shapes; shield dummy inputs still constrained by
  `extAmount > 0` pool-side.
- Membership: Poseidon Merkle path at depth 27, leaf index `< 2^27`,
  zero-amount input skip pattern cannot be abused to spend a non-member
  note; domain-separation tags (`sei-private-pay/v1/…`, frozen identifiers)
  used consistently with SDK/contracts/Stellar.
- Nullifiers: derivation binds commitment, leaf index, spend key;
  `nf0 ≠ nf1`; commitments recomputed from note fields; output commitments
  well-formed for the stated token/amount/owner/blinding.
- Binding: `chainId`, `pool`, `extDataHash` are public inputs that cannot
  be optimised away or substituted; public-input order matches Spec §6,
  the Solidity verifier, the SDK, and the Stellar signal encoding.
- Variable insertion (if built): public output count/`isZero` flags are
  bound in-circuit to actual output amounts; privacy leak of output shape
  assessed. Emergency exit (if built): one real input, zero outputs,
  `extAmount = -amount + fee`, recipient/relayer/chain/pool binding equal
  to the join-split standard, no leaf insertion possible.
- Under-constraint review of every template, including circomlib
  components as used (Poseidon, Num2Bits, IsZero, IsEqual,
  ForceEqualIfEnabled); circomspect output triaged but not treated as
  evidence of soundness (`packages/circuits/CIRCOMSPECT.md`).
- Reproducible compile: clean-machine build reproduces the frozen
  `r1cs`/`wasm` hashes; constraint count and public inputs as documented.

### A2. EVM contracts (`packages/contracts/`)

Files: `src/BatinPool.sol`, `src/IncrementalMerkleTree.sol`,
`src/MerkleZeros.sol`, `src/JoinSplitVerifier.sol` (generated; audit the
generation path and constants against the ceremony vkey, not hand edits),
`src/EscrowShield.sol`, `src/CctpShieldWrapper.sol`, `src/BatinNames.sol`,
`src/BabyJubJub.sol`, `src/vendor/PoseidonT3.sol` (vendored; verify
unmodified + correct parameters), `src/ShieldVault.sol` and
`src/MockUSDC.sol` (must be excluded from mainnet deployment; auditor
confirms deploy scripts cannot ship them to a mainnet config), deploy
scripts in `script/` (chain-id guards, constructor arguments, key handling
via env files outside the repo).

Invariants and properties to verify/fuzz:

- Accounting per asset: pool balance = Σ unspent approved notes + Σ pending
  amounts + locked leaf fees; `pendingTotal` tracking; caps (per-deposit,
  pool) enforced including via escrow/wrapper routes.
- Deposit state machine: PENDING → APPROVED (ASP only) or REFUNDED
  (depositor only; escrow route refunds to the escrow), terminal states,
  no approve-after-refund or refund-after-approve, batch approval writes
  one root, commitment-pair hash check on approval.
- Spend path: known-root check (roots valid forever), nullifiers unspent,
  distinct, `< r`; commitments `< r`; ciphertexts exactly 113 bytes (or the
  D13 format); transaction-kind table (shield/transfer/unshield shapes,
  recipient/relayer/fee rules, relayer binding R3); `chainId`/`pool` from
  chain state; leaf fee exactness (`msg.value == leafFeeWei`), locking,
  and sponsor payment; tree-full behaviour and emergency-exit path.
- Transfers out: reentrancy lock, state before transfers, native send
  failure reverts, ERC-20 balance-delta check on shield, fee-on-transfer /
  blacklist / pausable-token behaviour of real USDC, refund to a
  blacklisted depositor leaving the record PENDING.
- Immutability claims: no owner/upgrade/pause/sweep/verifier-swap surface,
  ASP poster can only approve, wrapper allowlist constructor-fixed,
  wrapper rescue scope and events, escrow receiver-bound commitment and
  fee caps (2% / 1 USDC), CREATE2 address derivation matches SDK.
- Gas/DoS: insert path at depth 27, batch approval bounds, griefing via
  pending-deposit spam, leaf-fee economics under the §5 repricing band.
- Deployment correctness: constructor arguments vs deployment-freeze
  record, verifier constants vs ceremony vkey, source verification,
  `SECURITY_NOTICE` accuracy per network (a mainnet pool must not claim
  testnet-only, and a testnet pool must keep claiming it).

### A3. Stellar pool (Soroban)

**Blocker today:** the pool source is outside this repo
(`deployments/stellar-testnet.json` references external spike reports).
Audit cannot start until the Rust source, build instructions, and deployed
Wasm hash are in-repo at the freeze commit (G15). Scope once present:

- Inline Groth16 verification via BN254 host functions against the ceremony
  vkey; proof/signal byte encoding vs SDK (`packages/sdk/src/stellar/`);
  chain/pool signal binding; depth-27 tree and Poseidon parameters
  (soroban-poseidon, never Poseidon2); nullifier storage, TTL extension,
  permissionless bump, rent-keeper procedure.
- Roles separated (`asp_poster`, `cctp_relayer`, operator distinct),
  `cctp_shield` authorisation, pending/approve/refund parity with EVM,
  7-decimal amount handling, escrow-equivalent shield path or explicit
  operator-trust labelling, event emission completeness for the archive
  (leaves, nullifiers, deposits, roots).

## Track B — SDK, app, services

### B1. SDK (`packages/sdk/src/`)

Note/key derivation (HKDF labels, spend/view keys, `batin1` address
checksum and subgroup checks), join-split witness building at depth 27/20
(including dummy-only refusal), note encryption and sender self-check
(Spec §8.2 — ciphertext correctness is *not* proven in-circuit, so this
check is load-bearing), claim-link/QR/request parsing (fragment secrets,
chain/pool/token/amount binding, expiry), scanner and event-cache integrity
(root verification before adopting archives), activity sync encryption,
disclosure export limits, checkout/invoice/x402 helpers, escrow address
derivation, solver client (quote verification, trust-disclosure surfacing),
Stellar wallet/archive modules. Amount parsing must be strict and exact
(no float paths, no silent rounding, cross-format address rejection).

### B2. Web app (`apps/web/`)

Seed handling (passkey PRF wrap, passphrase scrypt wrap, lock timeout,
never deriving keys from signatures), proving worker and artifact hash
pins, fragment-secret handling (strip on read, never sent to server, no
analytics echo), address validation, balance display only from verified
sync, claim/send/withdraw review screens showing exact fees and trust
disclosures, API routes (`app/api/`: relay, sponsor, asp, solver proxy,
checkout, handle, phone, names, passkey-backup, activity-sync, events,
stellar-events, x402) for auth, rate limits, input validation, webhook
HMAC, OTP handling, and error leakage. Build integrity: reproducible
build/published hashes per D11, dependency audit, `prepare-assets.mjs`
artifact handling (real binaries, hash-pinned, no decode paths).

### B3. Solver (`packages/solver/src/`)

Quote signing/verification and expiry, one-time address derivation from the
solver seed and seed custody, watcher correctness (seen-commitment
persistence, restart resume, no double payout, amount/token mismatch
handling), payout workers per lane (public payout, private-Base/Stellar/
BNB/Elysium/Celo), CCTP burn/forward/self-relay recovery, inventory
reservation and ledger reconciliation, per-claim/daily caps, finality
waits per chain, stuck-quote procedure, shield-address sweeping, relay
classes (sponsor policy, simulation, rate limits), key separation between
solver/ASP/relayer/rescue roles, hosting/tunnel failure behaviour (fail
safe, never silently spend a link). The auditor must state plainly which
lanes remain trusted after D6 and whether caps/bond match the UI copy.

### B4. Relayer / sponsor / ASP service (`packages/relayer/src/`, web relay)

Policy checks, account-bound quotas and the single authoritative daily
budget (freeze checklist §5.2), reserve/settle accounting including leaf
fee, simulation before send, nullifier dedupe, IP-limit weaknesses,
ASP approval policy implementation (threshold, queue age, refusal path),
key custody and rotation, logging that does not leak link secrets or
seeds. Abuse test: dummy/dust recycling and botnet-shaped request floods
cannot exceed the daily budget or starve honest users beyond stated limits.

### B5. Escrow, checkout/POS, phone/handle, agent escrow

Escrow sweep/refund operations and fee-cap enforcement in clients;
checkout session/webhook flow and paid-detection matching (exact, unique,
never guessed); POS confirmation; phone OTP (SMS, code never returned,
enumeration limits, hashed directory) and handle claim/update auth;
MCP agent payments (`packages/mcp/src/`): per-agent limits, allowlists,
expiry/revoke, and the honest limit that agent escrow is server-enforced
reservation, not an on-chain escrow — either audited as such or disabled
for mainnet value.

### B6. Infrastructure and operations

Hosting and deploy pipeline custody, domain/DNS, secrets management (names
and locations only in docs; values never in repo/logs), backup/archive
store configuration (private stores, no ephemeral-filesystem fallbacks),
cron jobs (ASP sweep, Stellar archive extend) with failure alerting,
monitoring/alerting per G18, incident runbook and Sev-1/2 notices,
key inventory and rotation, dependency/supply-chain pinning, CI integrity.
The ephemeral solver tunnel must not be in any mainnet path.

## Evidence the auditor receives and produces

Receives: freeze commits, spec, threat model, this scope, ceremony
transcript (Track B / deployment verification), deployment records,
test suites and how to run them, known-issues list (the honest limits in
`docs/architecture.md` and the freeze checklist §2 — hiding them from the
auditor is a process fail).

Produces: findings with severity, affected file/commit, reproduction or
proof, and remediation guidance; invariant/test coverage statement;
explicit statement of what was *not* reviewed; re-review of fixes as a
diff against the freeze commit. Batin publishes the report or summary per
D9 and records finding dispositions in the freeze record. Until then:
testnet only, unaudited, not for real funds — in the README, the app, and
every doc that mentions mainnet.
