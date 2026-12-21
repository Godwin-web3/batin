# Batin threat model

Status: testnet only, unaudited, single-party trusted setup — the setup
operator could forge proofs and drain a pool. Not for real funds. Updated
2026-12-21 for the depth-27 candidate and the mainnet freeze process
([mainnet-freeze-checklist.md](mainnet-freeze-checklist.md)). This document
expands Spec v2.1 §12–§13 and supersedes the summary there where they
differ; the user-facing summary is `apps/web/content/docs/threat-model.md`
and must not claim more than this document does.

Batin's guarantees hold only if all of these hold: the circuit and verifier
are sound, the trusted setup was honest, the contracts/SDK/app implement
the spec, and the user's device and seed are uncompromised. On testnet the
second is false by construction. Mainnet gates G9–G14 exist to make the
first three checkable; the fourth is narrowed, never removed.

## Assets and security goals

- **Pool funds** (USDC, and native asset where enabled): no one can create
  value, spend another's note, or withdraw more than they deposited, even
  with a compromised relayer, sponsor, ASP, solver, archive, or RPC.
- **Note ownership**: spending requires the spend key; viewing requires the
  view key; a claim link is bearer cash until claimed.
- **Privacy**: private transfers/claims hide amount, asset, sender, and
  recipient on-chain. Shield/unshield amounts, timing, and boundary
  addresses are public (Spec §12). Privacy is bounded by anonymity-set
  size and user behaviour; it is never absolute and never "untraceable".
- **Availability of exit**: every approved note can be spent or withdrawn
  without any Batin-operated party's permission (self-submit, third-party
  relayer, emergency exit). Convenience lanes may fail; exit must not.
- **Sponsor/operator floats**: bounded loss under abuse or key compromise.
- **Metadata**: IP, timing, deposit/withdrawal linkage, directory mappings
  (handle/phone), backup existence. Minimised and stated, not denied.

## Actors: can / cannot

| Actor | Can | Cannot (by design; audit must verify) |
|---|---|---|
| Passive chain observer | See shields/unshields/refunds in full (address, asset, amount, time), private-tx timing, roots used, nullifiers, commitments, ciphertexts, leaf-fee payments. Correlate amounts/timing. | See private transfer/claim amount, asset, sender, or recipient; link a note to its spend except by correlation. |
| Link/QR holder (incl. sender) | Claim the bearer note until a claim lands; sender can reclaim until then. First included spend wins (R1/R2/R4). | Claim after another spend lands; learn the sender's other notes. |
| Relayer / sponsor | Refuse, delay, censor; see IP, timing, nullifiers/commitments, unshield recipient+amount. Earn the proof-bound unshield fee. | Redirect funds, change amount/recipient/outputs (`extDataHash` + public inputs), take a fee from a private transfer (`fee = 0`), spend a copied proof as another relayer (R3). |
| ASP poster(s) | Refuse/delay deposit approvals; see pending deposit details (already public on-chain). | Move funds, change outputs, block a ragequit refund, approve a refunded deposit, retroactively exclude an approved note (no `aspRoot` in circuit). |
| Escrow sweeper (anyone) | Sweep a shield-address balance into the receiver-bound note, earn the capped fee (≤2%, ≤1 USDC), or not sweep. | Redirect the note (commitment checked on-chain), exceed the fee cap, rescue wrong-token sends (nobody can in v1). |
| Legacy ShieldVault operator (testnet) | Sweep vault funds to a note of its choosing — including itself. | — This is operator custody. Must not carry mainnet value. |
| Solver (inventory lanes) | Refuse/delay/default after a receiver claims into its one-time address; see amount, destination chain/address, timing. | Learn the sender or claim-link secret; take more than the quoted fee *if it pays out*. No on-chain refund exists — payout is trusted/bonded/capped per D6. |
| CCTP / Circle | Delay attestation/forwarding; blacklist the pool/wrapper and freeze its USDC; see burn/mint amounts and hook data. | Forge a shield into a different note (wrapper binds payload), touch native-asset notes. Issuer freeze of pooled USDC cannot be fixed in-protocol. |
| Wrapper rescue owner | Rescue any USDC/native stuck in `CctpShieldWrapper`, to itself. | Widen the source-domain allowlist (constructor-fixed, no setter); touch pool notes. |
| Setup operator (testnet) / ceremony collusion (mainnet) | **Forge proofs, drain the pool.** | Read notes or seeds. Mainnet defence is the multi-party ceremony: forgery needs every contributor's secret. |
| Website / app host / deploy pipeline | Serve modified JS that steals seeds entered into it; serve wrong circuit artifacts (hash pins must refuse); withhold service. | Reach a seed that never loads a modified build; forge on-chain state the client verifies against roots. |
| Archive / RPC provider | Withhold, delay, or serve stale events; see query IPs/timing. | Make the client accept a false history that fails root/commitment integrity checks; a missing nullifier event can overstate a displayed balance until sync catches up — display must not present unverified balances as final. |
| Directory operator (handle/phone/checkout) | See registrations/mappings it stores, refuse lookups, enumerate within rate limits. Phone number is hashed, OTP is the weak point until SMS + blinded lookup land. | Spend notes; learn balances. |
| Passkey-backup store | Withhold/delete sealed blobs; see existence, size, timing, IP. Squat a lookup id it somehow learns (denial of backup, not theft). | Read the seed (AES-256-GCM under PRF-derived key), overwrite a backup without the passkey. |
| Malware / compromised phone, unlocked seed | Spend everything. | Spend while the seed stays sealed and the passkey is uncompromised. Passkey gating narrows the window only. |
| Chain validators / sequencer | Censor, reorder (claim races resolve by inclusion), reorg within finality limits. | Forge proofs or break nullifier uniqueness on the canonical chain. Cross-chain lanes must respect each chain's finality before paying out. |
| Batin itself (all roles combined, testnet) | Everything the rows above can do, because one operator runs solver/relayer/ASP/sweeper/hosting today. | Spend an approved note without its key, or block self-submit exit — *except* via the testnet setup keys, which is why testnet is not for real funds. Mainnet key separation (G16) exists so this row stops being one actor. |

There is **no pool owner key**: no admin, pause, upgrade, sweep, or
verifier swap. An upgrade key would be a drain key. The cost is symmetric:
nobody can pause a pool in an incident either (freeze checklist §7).

## Attack paths and defences

### Forged proofs / pool drain
Single-party setup (today), ceremony collusion or retained toxic waste,
circuit under-constraint (e.g. missing range, membership, dummy-only, or
binding constraints), verifier bug, public-input aliasing (values ≥ field
modulus `r`), Poseidon parameter/domain-separation error, Stellar BN254
host-function misuse. Defences: ceremony (≥10 independent contributors,
beacon, verified transcript), independent circuit + contract audit,
`< r` checks on every public input, negative tests asserting the specific
rejecting constraint, circomspect as a lint only — never as the audit.
Residual: Groth16 soundness and BN254 assumptions; a break means successor
pool + emergency exit, if exit proofs remain trustworthy — if they do not,
there is no in-protocol recovery and copy must not promise one.

### Double spend / replay
Same note spent twice, across pools/chains, or via copied proofs. Defences:
nullifiers bound to commitment + leaf index + spend key, `nf0 ≠ nf1`
in-circuit and on-chain, known-root checks, `chainId` + `pool` as public
inputs computed from chain state (never calldata), `extDataHash` binding
recipient/relayer/ciphertexts, relayer binding (R3), Stellar chain/pool
signal binding. Cross-chain solver/CCTP lanes additionally need quote
idempotency, seen-commitment persistence, and finality waits so a reorged
source leg cannot pay out twice.

### Tree filling / lock-in (anti-spam)
Dummy-only spends (banned in the depth-27 circuit when `publicAssetId = 0`),
dust recycling (real inputs, two leaves out per spend), shield spam
(ASP-gated insertion; pending deposits do not consume leaves), sponsor
drain as the cheaper variant of the same attack. Defences: depth 27
(67,108,864 two-output transactions), immutable leaf fee (~0.001 USD
guidance, locked in pool), sponsor quotas/budgets (freeze checklist §5),
migration triggers at 50/70/90%, no-insertion emergency exit. Residual:
a funded attacker can still buy leaves at leaf-fee + gas + proving cost;
the fee prices the attack, it does not make it impossible. Variable
insertion, if dropped, doubles leaf consumption for exact payments —
capacity planning must use the as-built insertion rule.

### Censorship / delay
ASP refusal, relayer/sponsor refusal, solver non-payment, archive/RPC
withholding, validator censorship. Defences: ragequit refund that nobody
can block, self-submit, permissionless relayers and sweepers, multiple
RPC/archive sources with integrity checks, quote expiry, in-app queue-age
and refund guidance. Residual: convenience lanes are censorable by whoever
runs them; exit paths are the guarantee, and the UI must always show one.

### Deanonymisation
Amount/timing correlation across shield→unshield and across chains,
unique amounts, old-root proving (upper-bounds note age), self-submit
address linkage, shield-address reuse linking arrivals, payment-request /
handle / phone directory linkage, IP/timing at relayer/RPC/host, view-key
export revealing incoming notes and unclaimed outgoing link secrets,
payroll/checkout metadata, small anonymity sets. Defences: round-amount
presets, split/delay suggestions, latest-root proving, rotating shield
addresses, sponsored submission, honest anonymity-set meter, fragment-only
link secrets stripped from the address bar, no analytics on claim pages.
Residual: behaviour leaks more than cryptography. Copy must say so
(Spec §12, privacy-limits page); marketing must never contradict it.

### Client and supply-chain compromise
Modified web JS, malicious or compromised dependency, wrong proving
artifacts, poisoned archive, QR/link substitution, clipboard/screenshot
link theft, messaging-app cloud backups holding claim links. Defences:
artifact sha256 pins checked in-app and at build, reproducible builds /
published hashes (D11), sender self-check decrypting its own ciphertexts
before sending (Spec §8.2), strict address validation (format, checksum,
cross-format rejection) before proving, link expiry/reclaim nudges.
Residual: a web wallet's host is in the trust base until distribution is
pinned/native; dependency compromise is an audit-scope item, not an
afterthought.

### Key compromise, by role
Seed/passkey (total loss for that wallet), ASP poster (approval censorship;
on Stellar today also CCTP relay + operator — redeploy separates), sponsor/
relayer float (bounded drain), solver seed/inventory (one-time-address
notes + payout float), wrapper rescue owner (stuck wrapper funds), deployer
(no power after deployment if constructor args were correct — verify them),
archive/backup store credentials (availability/metadata), ceremony
contributor secret (only matters if *every* contributor's secret is known).
Defences: distinct keys and custody per role (G16), capped hot floats,
rotation runbooks, constructor-argument verification against the deployment
freeze record before any value moves.

### Stellar-specific
Soroban event retention (~7 days) vs archive gaps, nullifier/root storage
TTL expiry and rent, immutable combined roles, operator-swept shield
address (no CREATE2 escrow equivalent yet), 7-decimal amounts vs EVM
6-decimal (never mix units), depth-20 pool until redeployed at depth 27,
archive integrity proving leaves hash to an emitted root but not that every
nullifier event is present. Defences: durable archive + daily git copy +
gap alerting, rent keeper, permissionless TTL bump, role-separated
depth-27 redeploy, source in-repo before audit (G15). Until then Stellar
is testnet-only and must be labelled operator-carried where it is.

### Economic / operational
Sponsor budget exhaustion, gas-price spikes making sponsored lanes or
leaf-fee value uneconomic, native-price moves repricing the immutable leaf
fee, solver inventory imbalance per chain, CCTP fee/attestation changes,
USDC depeg or issuer freeze, MockUSDC chains mistaken for real value in
totals/UI. Defences: hard budgets with refusal + fallback, repricing band
triggering successor planning, per-chain inventory limits and
reconciliation, test-value labelling that never sums MockUSDC into real
totals, caps and gradual rollout (D10).

## Explicitly out of scope / accepted

Network-level anonymity (VPN/Tor is the user's layer), compromised OS,
coercion, physical device seizure with unlocked seed, quantum attacks on
BN254/BabyJubJub (a future migration, not a launch claim), and privacy
against an observer who already knows both boundary transactions. Listing
these here means the UI and docs must not imply protection against them.

## What must change before this model describes mainnet

Ceremony replaces the setup row; audit verifies the "cannot" column;
plural ASP, escrow-only shield path, separated Stellar roles, stable
solver hosting with bond/caps or CCTP-only lanes, emergency exit live,
sponsor quotas account-bound, app distribution integrity decided. Each maps
to a gate in the freeze checklist; until its gate passes, the testnet row
above is the truth and copy must keep saying so.
