# Batin build log

Testnet only throughout. Dates are when work was proven live, not when started.

## 2026-12-24 (branch fix/throwaway-test-friction) — throwaway-test friction fixes

Stellar archive self-extends in the background when stale (daily cron left
it hours behind); Stellar sync is bounded with one retry and a failed
chain settles the home total as partial instead of spinning forever.
Sei sponsored-gas caps raised (25→200/day global, 3→20/day per client)
so a new wallet is not blocked by shared-IP test traffic. The app now
pokes the shield sweep watcher while a shield address is on screen, so
Base shield arrivals are detected in seconds, not at the daily cron.
Withdraw opens on the richest chain only when it holds money (else Sei,
not a zero-balance Celo). App always opens Personal; passkey notice
dismissal persists; Copy-labelled buttons copy instead of opening a
share sheet; name claims log to Activity; solver operator/legacy shield
addresses no longer raise a scary mismatch warning when the derived
address is shown. Web tests 154/154, typecheck clean.

## 2026-12-24 (branch fix/locked-wallet-fresh-start) — locked-wallet fresh start

Throwaway testing found a locked wallet had no way to start over on the
same device: unlock or restore-different only. The locked screen now
offers "Create new wallet / Erase this device wallet" behind a strong
confirm (backup-first warning, type ERASE). Erasing clears only Batin's
own `batin.*`/`batin-` local and session storage keys — never a blanket
storage clear — and returns to onboarding; the passkey, passkey cloud
backup and saved backup files are untouched and no money moves on-chain.
Restore passkey and backup-file errors are now separate states, so a
passkey error no longer renders twice. FAQ and quickstart document the
reset path. Testnet only, no circuit or contract change.

## 2026-12-24 (branch fix/docs-depth27-cleanup) — stale depth-20 wording cleanup

Landing, status, docs, README and architecture no longer claim only
Base/Robinhood run depth-27 instant-shield pools. Correct state: all six
EVM testnets depth 27, no ASP; Stellar depth 20 ASP-approved; old EVM
pools exit-only.

## 2026-12-24 (branch feat/celo-pool-redeploy) — Celo depth-27 pool redeployed; shield live on all seven

Godwin claimed 1 CELO from the Celo Sepolia faucet to the solver wallet,
unblocking the last depth-20 EVM pool. Celo now runs a depth-27
multi-asset no-ASP instant-shield pool
(`0xcDDFf1160357Ae8980364844A2a90bD7e875843c`, block 44837592, verifier
`0xC28D17C4Eb14358E6c3fE7a2e4141d92BB1D8c71`, same circuit; asset 1 native
CELO caps 1/10, asset 2 real testnet USDC caps 500/25,000) with a per-asset
USDC escrow factory (`0xC06160e86f8a48893ae69a298Ad492E5103e8662`) —
shield addresses are live on all seven testnets. SDK/web/solver/archive/
docs wired (generation 3, instant shield, depth-27 private-Celo prover;
Elysium/BNB private adapters also moved off the depth-20 prover). Old
depth-20 Celo pool (`0x4451f936…AB45`) is exit-only via Settings →
Emergency exit → "Old pool"; legacy escrow sweeps and ASP approvals keep
working, old shield addresses stay paused. Proof
(`packages/e2e/scripts/redeploy-pool-proof.ts celo`, throwaway keys):
shield 0.012 → private send 0.005 → claim link 0.002 → withdraw 0.003 →
emergency exit 0.003 → escrow sweep 0.002 USDC, all balance asserts
passed; proof gas paid in USDC via Celo fee abstraction (CIP-64
feeCurrency adapter) after deploys thinned the solver CELO float.
Testnet only, unaudited, no circuit change.

## 2026-12-24 (branch feat/redeploy-pools-4chains) — Depth-27 pools redeployed Sei/Elysium/BNB; Celo pending gas

Godwin approved redeploying the four pools that predated instant shield.
Sei (`0x5c21f349…F673`, block 291722173), Elysium (`0x2E8E8401…04e`,
38018803) and BNB (`0xd8048a23…330`, 150343371) now run depth-27
multi-asset no-ASP pools, same circuit/verifier generation as Base, with
per-asset USDC escrow factories — shield addresses are live on those
chains again. Celo's deploy is blocked on testnet gas: base fee ~93 gwei
makes pool+verifier ~0.43 CELO and the deployer held 0.0165; the Celo
faucet needs a browser/captcha or API key, so Celo stays on its depth-20
pool with shield addresses paused until funded (~0.5 CELO to the solver
wallet) and redeployed with the same scripts. SDK/web/solver/archives/
docs wired to the new pools; deposits shield instantly (no ASP wait),
relays report generation 3, cross-chain private adapters prove depth 27.
Old depth-20 notes did not move: each old pool is a separate frozen
anonymity set, balances exit in-app via Settings → Emergency exit →
"Old pool", legacy escrow/vault sweeps and ASP approvals for old pending
deposits keep working. Proof (`packages/e2e/scripts/redeploy-pool-proof.ts`,
throwaway keys): Elysium + BNB passed shield/send/claim-link/withdraw/
emergency-exit/escrow-sweep with balance asserts; Sei landed the same
txs with asserts through exit, final scan assert hit Sei RPC lag.
Testnet only, unaudited, no circuit change.
## 2026-12-24 (branch fix/supabase-archive-primary) — Supabase archive primary

Vercel warned Blob Advanced Requests at 75% of the 2,000/month Hobby
quota (shared across stores). Audit: the Stellar archive's hourly Blob
write was minor; the EVM archive read path called Blob `list()` (an
advanced request) per pool on cache miss. Stellar archive is back on
Supabase as primary (one `stellar-archive-v1` doc, CAS), Blob demoted
to read fallback + weekly snapshot only, and EVM archive reads use a
direct-pathname `get()` — no `list()` anywhere in the archive paths.

## 2026-12-24 (branch fix/archive-sync-cron) — Sync fix + QA pass

Sei/Stellar "Couldn't sync" on device: the Sei event archive had fallen
463k blocks behind (no EVM archive cron existed), so every phone paid a
17s+ extend-on-read, and the archive rate limit (6/hour) was exhausted by
one app open across six EVM chains. Archive extend now writes progress
incrementally with a time budget, a daily CRON_SECRET-gated
`/api/events/v1/extend` tick extends all six EVM archives, and the limit
is 60/hour. Fresh-origin Stellar sync verified against the Blob archive.
QA fixes: toast CSS (copy feedback was unstyled), Home Scan opens the
scanner tab, Send disables Review/Pay at zero/insufficient balance with
an inline reason, shield/backup QR codes on Receive/Add, payroll unicode
escapes, Robinhood in chrome/merchant copy, passkey escape sooner,
Stellar shield-address error detail, docs shield status corrected
(successor factories live Base asset 2/3 + Robinhood asset 3; Sei/
Elysium/BNB/Celo paused because their pools predate instant shield()
and assetToken() — verified absent on-chain, gas is not the blocker).

## 2026-12-24 (branch fix/stellar-archive-blob-prefix) — Stellar archive on Blob

Stellar archive store selection now reads
`BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN` — the env name Vercel creates
when the private `batin-stellar-archive-prod` Blob store is connected
with the `BATIN_STELLAR_ARCHIVE` prefix — with the legacy
`BATIN_STELLAR_ARCHIVE_BLOB_TOKEN` as a manual alias (prefixed name
wins). Blob keeps precedence over the Supabase `stellar-archive-v1`
fallback, which stays in place when no Blob token is set. Connecting
the store in Vercel is what flips production to Blob; an empty blob
starts from the bundled seed, so no history is refetched or lost.

## 2026-12-24 (branch docs/security-audits-page) — Security & audits page

Duke's 2026-12-23 external review (base `86ee0b1`: no pool drain, no
circuit break, B-01 Medium names misdirection, B-02/B-03/B-04 Lows, all
fixed and merged PR #20 main `6ff8eac`) added to the in-house audit
listing (`docs/security/in-house-audit.md`) alongside Dave's review and
in-house findings, with honest status: independent security reviews by
Dave and Duke plus in-house audit, no formal firm audit yet, Dave
re-test and ceremony still gated. New public `/security` page lists the
reviews, verdicts, fixes and remaining gates, linking the full audit
record rendered at `/docs/security-reviews`; nav, footer, landing and
`/status` link to it (`/status` no longer says audit not started).
Preview only, no main merge.
## 2026-12-24 (branch fix/ci-stellar-archive) — CI green, Stellar archive durable

CI: web imports solver source but CI never installed solver deps, so the
Web step failed on every main push. Added a Solver install/test/typecheck
step before Web and removed the CI deploy job (it needed a VERCEL_TOKEN
secret that was never set; production deploys through the Vercel Git
integration). Stellar archive: live store is now the existing Supabase
solver-state backend (`stellar-archive-v1` doc, CAS) when no Blob token is
set, seed refreshed to ledger 6416183 (112 events, 38 leaves, root
matches), GitHub archive workflow hourly with a 6-hourly stale alarm.
A private Blob store `batin-stellar-archive-prod` was created; connecting
it still needs a prefixed env connection so it cannot clobber
BLOB_READ_WRITE_TOKEN.

## 2026-12-24 (branch perf/slice1-benchmark-wins) — Preview sync fix

Preview phone check showed Base/Stellar/Elysium/BNB/Celo "Unavailable
in this build" and Sei/Robinhood "Couldn't sync": the batin-preview
project's env was branch-scoped to old feat/* branches (none applied to
this branch), and the BATIN_API_ORIGIN proxy list predated the
serverless solver/Stellar archive. Proxy list now also covers solver,
stellar-events, handle, phone, activity-sync and checkout (passkey
backup and status stay local); preview project env set unscoped for
preview: BATIN_API_ORIGIN=https://batin.online plus
NEXT_PUBLIC_SOLVER/STELLAR/ELYSIUM/BNB/CELO/ROBINHOOD_ENABLED=1.
Preview shares production's testnet pools/solver state by design.
Known residual: production's Sei event archive is empty (RPC pruned
past pool deploy), so a fresh origin's Sei sync still needs a synced
device to contribute the archive copy first. Preview only, no
production change.

## 2026-12-24 (branch perf/slice1-benchmark-wins) — Background proving UX

Phone bench v3: 8 threads warmed median 12.56s (6 threads 13.83s, worse);
circuit-trim analysis (workspace report) verdict: keep single circuit,
shape-split as successor generation. This slice hides the proof wait
instead: Send seals in the background on the review screen (address) or
once a link amount sits stable; Withdraw seals on its review screen
(Stellar quoted path excluded; claim stays explicit-tap only). Prepared
proofs are keyed by every bound field (kind/chain/asset/amount/recipient/
fee mode/fee), consumed once, invalidated on change/back/unmount, expire
after 10 minutes, and re-check nullifiers on-chain before submit; any
mismatch or background failure falls back to foreground proving. Preparing
never submits. Web tests 148/148 (8 new prepared-proof), typecheck clean,
no circuit change, preview only.

## 2026-12-24 (branch perf/slice1-benchmark-wins) — Performance slice 3 diagnostic

Phone slice 2 bench: depth-27 prove median 12.14s, 8 cores, no isolation
line in summary. Found slice 2's COEP premise wrong: vendored
snarkjs/ffjavascript has no SharedArrayBuffer; threading is blob workers
+ postMessage at hardwareConcurrency, so isolation never gated threads.
COEP reverted. Bench v3: version/commit/diagnostics first, nested-worker
count, depth-27-only 5 runs, 6/4-thread caps, warmed-median fix. VM
profile: multiexp ~4.2s of ~4.7s prove, parse negligible. Preview only.
See docs/performance.md.

## 2026-12-24 (branch perf/slice1-benchmark-wins) — Performance slice 1

Benchmark + safe wins, preview only, no circuit change: prover warmup
loads depth-27 artifacts first, sealed-store CryptoKey caching (100
reads 278ms -> 92ms VM), parallel restore reads, unchanged event-cache
save skipped, scan sweep Map lookup, /bench/prove warmed median +
scan/save/restore bench. VM depth-27 warmed proof ~4.9s (witness
~0.17s); phone target <8s unproven until phone bench. See
docs/performance.md.

## 2026-12-24 — Successor escrow factories for shield-address rotation

The claim-gas BabyJubJub change rotated V2 shield addresses, so successor
`EscrowShieldFactory` contracts were deployed before publishing the new
addresses: Base Sepolia asset 2 `0xe631891AFb78EB35d3a3261c07D944B69aA5CBa5`
and asset 3 `0x2627bA4E8CeFcC2DDBA44d18aFeB177f500345ee` (block 75833221),
Robinhood testnet asset 3 `0x43c8FDADf76688C46234EF4f70f0aebb07612b77`
(block 168484515). SDK derivation was verified against each factory's
on-chain `escrowAddress`. Previous factories stay sweepable: the watcher
and wallet derive legacy addresses with the creation-code pin that matches
the 2026-12-21 factories. Honest residual: shield addresses derived
2026-12-23 to 2026-12-24 under the Slice-D pin against the old factories
match no factory deploy address and must not be sent to (testnet only).

## 2026-12-24 (branch feat/names-desk-base) — Base canonical names registry + names desk

Canonical `BatinNames` registry moved to Base: deployed on Base Sepolia
at `0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e` (tx
`0x1085123efb9349c4d21ec562e85713e9133af9279b135d08d28653eee7eda89f`,
block 75730474, 1,230,816 gas, runtime 5,257 B). Reserved official names
unseeded, unclaimable, resolve empty. Legacy Sei registry is no longer
read for resolution; claiming a name never needs SEI. Names desk
(`/api/names/v1` quote/claim/status): availability, reserved and
lookalike checks, signed quotes binding name/owner keys/registry/nonce/
price/expiry/refund address, first basic name free in beta, dedicated
`BATIN_NAMES_DESK_KEY` role that fails closed on duplicate role address,
idempotent/fenced claim submission, resolution everywhere from Base with
fingerprint confirmation in send review. Live proof: `basedesk1224`
claimed through the desk key on Base Sepolia (tx
`0x58d35eb770bc0f813fa28918e5af1d49763a68ae5915d0201ae5069c8cb7b0b9`,
1,190,724 gas) and resolves correctly. Honest limit: premium/short/
extra/business names are a paid class with pricing deliberately unset
(`beta_unpriced`) and private-payment watching not wired, so paid
claims fail closed with no payment taken; refund state machine is
implemented and tested but no paid payment can strand yet. No circuit
change, no production deploy.

## 2026-12-24 (branch fix/batinnames-claim-gas) — BatinNames claim gas fix

BabyJubJub arithmetic moved from affine coordinates (two modexp inversions
per addition) to extended twisted-Edwards coordinates (one inversion per
scalar multiplication). A current-format BatinNames claim drops from
13-14m gas (unlandable on Sei Atlantic-2, 12.5m block limit) to ~1.19m
gas in forge and 1,439,532 gas for a live testnet claim. Auth, replay,
reserved-name, subgroup and dedicated-auth-key checks unchanged;
differential fuzz tests compare against the old affine formulas.
New registry deployed on Sei Atlantic-2 at
`0x31d63959a43a2F9d823DCA1DA1B52457a4b1AECF` (tx
`0x434213dc779d32c297a60966dbba1f099a50d1506d9df5f6c09ffdfa39ae3bf6`,
block 291606657); reserved names unseeded, cannot be claimed, resolve
empty; live test claim `gastest1224` landed (tx
`0xcacc236ed51b443efdf7ae19dd0df3ec6732f19662bc686dfab05c9ec0b130a5`).
Shared-library change rotates EscrowShield creation code: SDK
`ESCROW_CREATION_CODE_V2` pin regenerated, so V2 shield addresses rotate
and successor factories must deploy before publishing new addresses; old
factories/escrows keep working. NAMES_BYTECODE pin regenerated. No
circuit change, no production deploy.

## 2026-12-23 (branch fix/duke-b04-smaller) — Paged sync above 100k events + payout evidence

Duke B-04: the 100k event bound now caps one untrusted archive/cache/RPC
page, not a validated pool history. SDK scan/leaves, cache block-page
merge, dense RPC subdivision, web log validation, paged archive serving
and contribution all accumulate above 100k with the same archive-poisoning
protections (per-page bounds/conflicts, root + state verification, RPC
overlap authority). Smaller: archive load uses actual pool depth,
`claimLinkToSolver` passes wallet depth, solver payout evidence verifies
on-chain (ERC-20 transfer / pool Shielded log) with fail-closed polling
and solver-reported labelling otherwise. Escrow factories identified as
2026-12-21 freeze generation (drain-fix generation, pre-headroom-escape);
Stellar oversized ciphertext now skips that candidate, Soroban enforcement
unconfirmed. No circuit change, no production deploy.

## 2026-12-23 (branch fix/duke-disclosure-solver) — Disclosure and solver-polling hardening

Stacked on the names-registry refresh. Disclosure decode/encode/verify now
reject repeated leaf indexes, commitments, or nullifiers (including
non-canonical numeric spellings) before any chain read, so one genuine note
cannot be counted repeatedly or paired with a changed-amount copy. The
read-only viewer matches verification results to notes by row position for
totals, list, and CSV instead of by leaf index. Solver polling validates a
polled quote before saving it or calling `onUpdate`, rethrows
`quote_binding_mismatch` immediately, and no longer attaches the mismatched
quote to that error; the claim screen also refuses to display a quote from a
binding-mismatch error. Regression tests cover exact/changed duplicates and
mismatched paid quotes. Tests: SDK 166/166, web 135/135, SDK and web
typechecks clean. No circuit change, no production deploy.

## 2026-12-23 (branch fix/names-registry-refresh, preview https://batin-preview-6y82c1b4f-godwin-web3s-projects.vercel.app/app) — Names registry refresh

Deployed the current-generation `BatinNames` registry on Sei Atlantic-2
at `0x30fFC3e98934ba31Ce386AA9C0DC7aF4158661e6` (tx
`0x48ccb646600141947e4eb40bc9f206992286efe90bcbb85e6cde27bbc69a174e`,
block 291596970) and pointed web config, deployment record, and contracts
doc at it. Reserved official names are unseeded on this testnet
deployment: they cannot be claimed and do not resolve. Read-only checks
confirmed runtime size, reserved-name behaviour, and empty resolve/auth
records. A current-format own-name claim simulation succeeds only above
the Sei testnet block gas limit (between 13m and 14m gas), so new name
claims remain unavailable until a gas-optimization follow-up; resolution
no longer uses the previous registry in this branch. No circuit change,
no production deploy.

## 2026-12-22 (branch fix/audit-integration-2026-12-22) — Legacy-custody seed migration exception

Operator key/seed rotation found a contradiction: pre-split custody
derived from the quote seed, so `BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX`
must equal the unchanged quote seed to keep old Sei/Stellar shield
addresses sweeping, but seed-separation checks treated that equality as
fatal (shield/quotes would disable in production). Legacy custody
(sweep-only, never new registrations) may now equal the quote seed; it
must still differ from fresh custody/prover seeds. Tests:
key-separation solver 13/13, web core 5/5.

## 2026-12-22 (branch fix/solver-money-audit-2026-12-22, not deployed) — Solver money audit Slice A

Own-audit H1/H3/H4/H5 + solver mediums, base main 7077586, circuit
unchanged. Lease renewal + fencing token checked on every durable
persist/money step (quotes + shield sweep); private-Base
intent-without-hash parks and reconciles by deterministic nonce +
chain scan + Iris before any re-send, burn carries a deterministic
idempotency key and reuses its nonce. Quote creation validates before
the lease, per-client/global active + reservation caps, durable
creation budget in the ledger, 180s default reservation hold, terminal
quotes pruned. Durable signed reservations for public +
private-elysium/bnb/celo with on-chain inventory reconciliation
(deficit blocks quotes) and automatic Sei refund of unpayable
claim-seen quotes. Shield registry: registration budgets, fair sweep
cursor, empty-entry backoff, signed deletion (merge-aware),
sweep intent persisted before the sweep tx, per-receiver receipts.
Durable sponsor budgets (Sei sponsor/relay, per-chain relays) in
signed CAS state; solver state docs HMAC-signed when a secret is set,
file state fail-closed in production, preview state needs explicit
separate-project acknowledgement; payout re-verifies the Sei claim
on-chain. Tests: solver 125/125, web lib/server 46/46. Branch only:
not merged, not deployed. See docs/security/solver-money-audit-2026-12-22.md.
## 2026-12-22 (branch fix/audit-archive, not deployed) — Audit H7 archive trust completion

Archives/caches are hints, RPC authoritative on overlap, in web wallet,
SDK and server archive: hard bounds before allocation (leafIndex, event
count, ciphertext/body size — was a sync DoS incl. the unauthenticated
contribution endpoint), conflicts drop the hint/cache and resync from
RPC (fail closed if retention prevents it) instead of first-write-wins
persisting/re-contributing poison, SDK nullifiers no longer union-merged,
archive adoption verifies nullifiers + deposits on-chain on top of the
known-root leaf check, Stellar wallet refuses archive sync without a
view source to verify the root against the pool, `clearScanMemo()` wired
to web lock and forget-device clears event caches. Ciphertexts older
than the RPC overlap remain unauthenticated residual (docs/archive-trust.md).
Circuit unchanged. SDK tests 156/156, web tests 114/114, typechecks clean.
Branch only: not merged, not deployed.
## 2026-12-22 (branch fix/audit-client, not deployed) — Client redirection audit fixes (Slice B)

HIGH 6/8/9 + client mediums from the 2026-12-22 own-audit. Merchant
external pay builds and proves the shield on the payer's device (no solver
calldata). Tag links cannot silently overwrite a saved `@name`.
`$handle`/phone directory records are view-key-signed and verified
on-device with fingerprints + pinning; the plaintext claim secret is gone.
Shield addresses bind to the locally derived escrow (Stellar pinned +
labelled); quote polling binds to the accepted quote with payout evidence
and an explorer allowlist; `@name` review binds and re-resolves; checkout
never auto-creates from URL params and labels return origins; QR/pay URLs
confirm external origins; disclosure/payslip fragments are stripped with
signer fingerprints; lock/forget clear scan memo, prover, event cache and
every `batin.*` key; encrypted stores are slot-bound with rollback
refusal; Robinhood RPC added to CSP connect-src. Phone OPRF not done —
honest disclosure shipped instead (see doc). No circuit/contract changes.
Detail: `docs/security/client-redirection-audit-2026-12-22.md`.
## 2026-12-22 (branch fix/audit-contracts, not deployed) — Audit Slice D: contracts/deploy/keys

Fail-closed split keys in production across solver + serverless
relay/shield/quotes + Sei/Stellar (legacy shared key fills no role,
duplicate role addresses disable the module, role addresses in health,
quote/custody/prover seed separation with legacy-custody sweep window;
`docs/key-rotation.md`). DeployMainnet guards: ceremony-manifest
verifier codehash pin, derived TAG, beta-range asserts (poolCap
<=$2,500, maxDeposit <=$50, min $1, sunset 80-100d, leaf-fee cap),
pre-broadcast simulation. Escrow escape also opens when pool headroom
< minDeposit or escrow balance < minDeposit (creation code changed:
new escrow addresses rotate, pins regenerated). BatinNames:
constructor-seeded reserved official names, no admin key, name
authority moved to a dedicated auth key (view key never shareable,
`docs/security/view-key-authority.md`). Beta caps sign-off doc
(poolCap hard, per-user/tx app-level). Forge 121 pass, solver 118,
web 113. Branch only: not merged, not deployed; production deploy
requires split keys/seeds in env first.

## 2026-12-22 (branch feat/serverless-stellar, not deployed) — Serverless Stellar relay

`/api/solver/stellar-relay/info|transact|approve` now runs inside Vercel
functions (`apps/web/lib/server/serverless-stellar.ts` +
`serverless-stellar-core.ts`, same `StellarRelay` class, sponsor gate and
200 sponsored/day per-instance soft cap unchanged; hard ceiling stays the
relayer's small testnet XLM float) with split env keys
(`BATIN_STELLAR_RELAYER_SECRET` / `BATIN_STELLAR_ASP_SECRET`, legacy
`STELLAR_*_SECRET` fallback, same-account refused, optional
`STELLAR_RPC_URL` / `STELLAR_POOL_ID`). Unconfigured falls through to the
`SOLVER_URL` proxy as before; `/api/solver/health` reports
`stellarRelayAvailable`/`stellarSendAvailable` from serverless config.
No solver process/tunnel needed for Stellar relay once env is set.
Branch only: not merged, not deployed, env values not yet set.## 2026-12-22 (preview) — Serverless shield-address watcher

Shield-address registration, sweep watcher and receipts run in Vercel
functions with durable state (solver-state) (`serverless-shield.ts`: hydrate
state -> /tmp, unchanged `ShieldAddresses`, CAS persist with three-way
merge, lease-guarded bounded ticks). Daily cron backstop
(`GET /api/solver/shield-tick`, CRON_SECRET) plus opportunistic ticks
after API requests and a rate-limited public nudge, since Hobby cron
is daily-only. Checkout reads receipts locally when configured.
Unconfigured deployments keep the SOLVER_URL proxy behaviour.
Solver tests 114/114, web tests 91/91, typechecks clean. Preview only;
production unchanged. See `docs/serverless-shield.md`.## 2026-12-22 — Serverless cross-chain quotes (no tunnel/VPS)

`POST /api/solver/quotes`, `GET /api/solver/quotes/:id` and
`GET /api/solver/chains` now run inside Vercel functions when configured
(`apps/web/lib/server/serverless-quotes.ts`), reusing the solver state
machine/adapters with the quote ledger as one durable CAS document
behind `solver-state.ts`. Payout worker is a bounded tick driven by
quote reads, opportunistic `after()` ticks, a rate-limited
`POST /api/solver/tick` nudge, and a daily cron backstop
(`GET /api/solver/tick` + `CRON_SECRET`; Hobby cron is daily-only).
Persist is awaited before quote issuance, the `paying` transition,
adapter stage/intent patches and payout broadcast hashes, so a killed
function parks/reconciles instead of double-paying. Modes gate
honestly by flag+role keys (public, private-base/stellar/elysium/bnb/
celo); health reports gates + last tick. Shield-address and Stellar
relay still need the optional solver process. Detail:
`docs/serverless-quotes.md`. Not deployed; preview + env + cron wiring
pending.
## 2026-12-22 — Zero-cost serverless relay (no tunnel/VPS)

Per-chain EVM relay sponsor (Base/Elysium/BNB/Celo/Robinhood
info|transact|approve|gas) now runs inside Vercel functions
(`apps/web/lib/server/serverless-relay.ts`, same `BaseRelay` class,
proof-bound fees, 200 sponsored/day + 25 drips/day caps per instance,
per-client rate limit) with split role keys from env
(`BATIN_SOLVER_RELAY_KEY` / `BATIN_SOLVER_ASP_KEY`, legacy fallback).
`/api/solver/health` answers serverless. Cross-chain quotes,
shield-address watching and Stellar relay remain optional
solver-process services proxied only when `SOLVER_URL` is set.
Web tests 85/85, typecheck clean.

## 2026-12-22 (preview) — Unnoticeable-gas model

Private sends and claims are free for the receiver on every sponsored
EVM chain: fee 0, exact amount, no gas needed, first claim sponsored in
the beta. Cash-out pays the quoted network fee in the shielded
stablecoin (0.05 USDC / 0.05 USDG / 75 cNGN), exact-amount by default
(recipient exact, fee on top), deducted option kept; claim-to-public
uses deducted so a balance that only just covers the link still lands.
Solver relay gate (`checkBaseSponsored`, shared pure policy in
`packages/sdk/src/gas-policy.ts`): extAmount 0 must be fee 0, unshield
fee capped at the quote per asset, above refused (`FEE_TOO_HIGH`);
`info()` exposes `fees`/`minUnshieldFee`/`sponsorBudget`. Free paths
stay capped: 200 sponsored/day/relay, 25 gas drips/day, 20 req/min/IP
rate limit; withdrawal/checkout/cross-chain fees fund the gas. $1 exit
drill sponsored copy, emergency-exit self-submit honesty kept. Solver
tests 113/113, SDK gas-policy 4/4, web tests 85/85, typechecks + web
build clean. Preview only; production unchanged.

## 2026-12-22 (preview) — Solver key separation

Branch `feat/solver-key-separation`, preview only, production unchanged.
The single solver EVM key (payout inventory, CCTP burner, legacy ASP
poster, wrapper rescue owner, relay sponsor/gas drip on five chains,
shield sweeper/vault operator, private-inventory shielder) is split into
least-privilege role keys (`packages/solver/src/keys.ts`):
payout/cctp/asp/relay/sweeper/inventory, rescue cold with public address
only, legacy `SOLVER_EVM_*` fallback with warnings,
`SOLVER_REQUIRE_SPLIT_KEYS=1` mainnet gate refusing shared/legacy/rescue
keys, 0600 key-file enforcement, relay info reporting sponsor vs ASP
poster separately, web relayer/ASP same-account flag in `/api/status`.
Legacy ASP poster, wrapper rescue owner and ShieldVault operator are
immutable on deployed contracts, so the old key stays for those until
retirement/redeploy (migration plan in `docs/solver-key-separation.md`).
Solver tests 113/113, typecheck clean.

## 2026-12-22 (preview) — Seven-testnet copy

- Landing, site chrome/menu, status page, docs, README: Robinhood is the
  seventh testnet (Sei, Base, Stellar, Elysium, BNB, Celo, Robinhood) with
  MockUSDG named as a test token; depth-27/no-ASP instant shield stated for
  Base and Robinhood only, the other five pools depth 20 and ASP-approved;
  stablecoin-first copy (SEI and other native tokens are gas only, not a
  balance). Copy only; production unchanged.

## 2026-12-21 (preview) — Robinhood testnet deploy + proof

Godwin claimed the official faucet (0.01 test ETH). Robinhood Chain testnet
(46630) deployed, testnet only, unaudited, single-party setup: depth-27
multi-asset pool `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca` (ETH id 1 +
MockUSDG id 3, no ASP, leaf fee 0, no sunset), MockUSDG
`0x6A57A748771f2d499E4B499B51075feB382218A2`, verifier
`0x4451f9364AC7CF3f4a1791b6C613F471A969AB45`, Poseidon5
`0x51e3bca940aebf614b994fcfac9ab2db6e0e792d`, asset-3 escrow factory
`0x6c90875714f92934a0134b725d639ef83548897e`. Record:
`deployments/robinhood-testnet.json`.

Proven live (`robinhood-testnet-proof.ts`, all balance asserts passed):
instant shield 5 MockUSDG, private send 2, claim link 1, emergency exit 1,
per-asset escrow sweep 1. MockUSDG proves asset plumbing only; real Paxos
USDG verification remains a mainnet gate.

## 2026-12-21 (preview) — Integration + Base Sepolia depth-27 redeploy

Branch `feat/pre-redeploy-integration` from freeze `16ab795`: merged Dave
tracks (`3058836`, `f05b470`, `6f696c9`, `1352e5b`), assetId solver/checkout
(`5c5e665`), per-asset UI (`b50a1a9`), escrow factory deploy (`e5bee35`),
Poseidon pin/real binaries (`883beea`), in-house audit (`fa69240`) and
origin/main onboarding (`806fb90`). Final circuit is the shield-dummy-only
16,006-constraint build as real binaries in `packages/circuits/build/`
(legacy depth-20 separate, no b64). Escrow creation pin regenerated.

Base Sepolia redeployed (testnet only, unaudited, single-party setup):
pool `0xCbdDF68bb92B75e094533de26b0e287b9fB435BF` (depth 27, leaf fee 0,
no sunset, assets ETH/USDC/MockUSDG), MockUSDG
`0xE7fC362c1389BfbA9c799E312f31F2F746a53361`, per-asset escrow factories,
CCTP wrapper `0x3aeA3E8a51e4A8724c7aC6dbAEaB12Be4e8Bdf28`. App + solver
registries cut to the new addresses; solver watcher registers
`chain:assetId` escrows and sweeps with the freeze ABI. Robinhood testnet
(46630) not deployed: deployer balance 0, faucet blocker.

Proven live on Base Sepolia (`base-sepolia-redeploy-proof.ts`): instant
shield 5 USDG, private send 2, claim link 1, emergency exit 1, per-asset
escrow sweep 1, and old depth-20 pool rescue (shield/approve/unshield
USDC). Suites: forge 107 pass/2 skip, circuits 33, SDK 142, solver 101,
relayer 5, MCP 17, web typecheck + 85 tests + production build.

## 2026-12-21 (preview) — Three-step onboarding

Branch `feat/onboarding-3step` (merged via origin/main 806fb90). Preview only.

- Opening the app now shows three plain steps before passkey creation or
  restore: private destination, shield address/payment link claiming, and
  passkey wallet with restore on a new device. Skip and Back are included;
  the final step offers Start and Restore on this device. Claim, request,
  POS, and checkout entry flows are unchanged. The landing "What Batin
  does" section also gets more breathing room around the headline and a
  narrower lede so the text wraps cleanly.

## Unreleased (branch `fix/dave-contracts`) — Dave report track I (contracts)

- #6 split-sweep fee: EscrowShield absolute sweeper-fee cap is now per
  rolling 24h window per escrow, not per sweep, so splitting a large
  balance cannot multiply maxFeeAbs into 2% of the whole balance;
  fee-free sweeps always work. Sweep also requires outputCount == 1.
- #11 garbage ciphertext: Swept re-emits the public blinding; SDK scanner
  recovers a swept note from Swept data (commitment-verified) even when
  the sweeper supplied garbage ciphertext, and chain.ts gains
  fetchEscrowSweeps for the receiver's own escrow. App sync still has to
  call it. Escrow creation code V2 + ABI regenerated (new escrow
  addresses — new generation only).
- Verified already-fixed at freeze 16ab795 with new regression tests:
  #2 BatinNames replay (cross-chain/contract/label/nonce), #3 CCTP
  wrapper has no pending state (shield atomically or heldUsdc +
  owner rescue capped at held), #5 escrow signed escape after sunset
  and after asset cap full.

## Unreleased (branch `fix/dave-circuit-shield-dummy`) — Shield is dummy-only in-circuit

- Dave report finding 4: a join-split shield (`extAmount > 0`) could also
  burn a real note (`ins + extAmount = outs`), but shield callers account
  only for `extAmount` (pool backing/pull, escrow sweep checks
  `commitment0` only, CCTP refund returns `extAmount` only), so the burned
  note's value escaped that accounting. Circuit now enforces
  `extAmount > 0 ⇒ sumIns = 0` (sign from bit 96 of the
  `extAmount + 2^96` range check; transfer/unshield/exit unchanged);
  SDK `buildJoinSplit`/`buildStellarJoinSplit` mirror the guard.
  16,002 → 16,006 constraints at depth 27. Depth-27 wasm/zkey/verifier
  regenerated (single-party testnet setup reusing the depth-27 phase-1
  ptau; see packages/circuits/setup/TRANSCRIPT.md), b64 artifacts +
  manifest + proof vectors updated. Deployed depth-20 pools unaffected
  (their circuit predates the rule; successor pools get it). Not deployed.

## Unreleased (branch `fix/poseidon-pin-binaries`) — Verification blockers

- Poseidon5 pin: `Poseidon5Pin` (runtime codehash `0xa8ed314c…`, creation
  sha256 `4e2f87a3…`, functional `poseidon([1,2,3,4,5])` vector) enforced
  in the `EscrowShieldFactory` constructor, `DeployMainnet` (pre-broadcast
  + readback) and the testnet escrow deploy script (creation hash before
  broadcast, codehash + vector after; stale factory args fixed). Contract
  tests now deploy the real circomlib Poseidon5 bytecode
  (`test/Poseidon5Fixture.sol`); mock kept only for pin-rejection tests.
  EscrowShield logic unchanged; only its solc metadata hash moved, so the
  SDK `ESCROW_CREATION_CODE_V2` pin + factory ABI were regenerated to match
  forge output (new-generation shield addresses derive from the new pin;
  already-deployed factories/addresses are unaffected).
- Circuit artifacts un-mixed: real depth-27 binaries in
  `packages/circuits/build/` (wasm 3,203,587 B `02029451…`, zkey
  10,585,101 B `e6067420…`, 12-input vkey), depth-20 binaries under their
  own names in `packages/circuits/legacy-depth20/` (`e6b020ae…` /
  `a1a6e0bc…`, 11-input vkey). Base64 parts deleted; prepare-assets
  decode/fallback paths removed, both sets hash-pinned. Solver default,
  e2e live-testnet scripts and smoke/gate5 now point at legacy-depth20;
  pool-flow depth follows `variableOutputs` (27 candidate / 20 legacy).
- Docs: stale depth-27 numbers fixed to 16,002 constraints / 12 public
  inputs (historical phase-1 comparisons kept); artifact-state sections
  updated in freeze checklist, ceremony plan, depth-27 and exit docs.
- Permanent Base/Robinhood mainnet fork tests
  (`test/ForkBaseRobinhood.t.sol`): token identity + DeployMainnet shape
  on live state, skip without `BASE_RPC_URL`/`ROBINHOOD_RPC_URL`.
  No broadcast, no mainnet deploy. Testnet only, unaudited.

## Unreleased (branch `fix/dave-scan-archive-address`) — Dave report SDK track (#1, #7, #8, #12)

- #1 scan memo keyed by domain-separated viewKey hash (was public ownerPub
  only: cross-wallet plaintext/link-secret leak + negative-cache fund
  hiding in multi-wallet processes); ciphertext memo hash widened 32-bit
  to SHA-256. Regression PoC both directions.
- #7 archive: conflicting deposit/approval/leaf/log entries throw instead
  of first-write-wins (EVM fromArchive/fromJSON/merge); Stellar archive
  with leaves but rootMatches=null refused; Stellar scan tries every
  ciphertext candidate per duplicate commitment (#12). Residual
  unauthenticated ciphertext/nullifier/deposit trust documented in
  docs/archive-trust.md.
- #8 object-form addresses validated like string form everywhere
  (validateAddress in encode/tx-plan/Stellar-normalize/escrow, viewPub
  subgroup check in encryptNote): ownerPub>=FIELD, off-curve and
  small-subgroup viewPub rejected.

## Unreleased (branch `feat/per-asset-ui`) — Registry-driven per-asset web UI

- Web asset lists now come from one per-chain registry (`CHAIN_ASSETS` in
  `apps/web/lib/config.ts`): only assets a deployed pool actually holds
  are listed, with pinned token, symbol, decimals, mock flag and
  auto-shield floor. Adding USDG/cNGN after a pool deployment is a
  registry entry, not a screen rewrite. Nothing new is live: USDG and
  cNGN are not deployed and are not shown as if they were.
- Home shows one row per registry asset per chain (plus any unlisted
  nonzero balance, labelled honestly, never hidden). The dollar total
  counts only flagged dollar assets; cNGN (naira), mock and native
  balances never enter it, and the total stays hidden until every
  counted chain has synced. Covered by `asset-rows.test.ts`.
- Send/Add/Withdraw/Exit/Claim/request/payroll asset lists are
  registry-driven; off-Sei engine calls take an explicit asset and
  refuse assets the chain's pool doesn't hold instead of coercing to
  USDC. Claim links for an asset a pool doesn't hold say so plainly.
- Shield-address watcher registers per chain + asset; a shield address
  is only published when the registry pins a fixed per-asset escrow
  factory. The old single-asset escrows stay paused and unpublished.
- Status page reads held/backing/caps per registry asset and warns if
  the pool's registered token differs from the registry pin.
  Testnet only, unaudited, no deploy.

## Unreleased (branch `feat/multi-asset-pool`) — Shared multi-asset pool

- Track A asset binding (branch `fix/assetid-merchant-checkout-solver`):
  merchant request v4 asset field (v2/v3 parse as USDC, non-USDC never
  priced as USDC in the payer UI; external deposit pay stays USDC-only);
  shield receipts + checkout sessions carry `assetId` and paid detection
  matches asset exactly (cNGN sweep cannot satisfy a USDC checkout,
  legacy receipts/sessions are USDC); solver quotes store and HMAC-sign
  `assetId` (legacy quotes keep verifying, tampering breaks the
  signature), non-USDC quote requests refused instead of coerced, claim
  note asset checked against the signed quote asset. Tests in SDK,
  solver, and web checkout-core. Testnet only, no deploy.

- One shared shielded pool per chain for allowlisted 6dp stablecoins
  (USDC 2, USDG 3, cNGN 4; native 1 testnet-only), replacing the
  pool-per-asset plan after checking Railgun/Privacy Pools v2/Penumbra.
  Circuit and ceremony unchanged: note commitments already bind tokenId,
  conservation is same-asset only, asset revealed only at the pool edge.
- Pool constructor takes an asset allowlist (id, token, maxDeposit,
  poolCap, minDeposit); per-asset backing/caps; unknown ids revert
  everywhere; no setter/admin — adding an asset means a successor pool
  generation + migration. Escrow factories are per asset (one shield
  address per asset per chain, per-asset sweeper fee cap). SDK asset
  registry + V3 ABIs + per-asset escrow derivation; solver/web shield
  value and sponsored-unshield gate accept USDG/cNGN. Deploy scripts:
  Base Sepolia native+USDC+MockUSDG, Robinhood testnet native+MockUSDG,
  DeployMainnet Base/Sei USDC + Robinhood USDG (not run).
  Design: docs/multi-asset-pool.md. Testnet only, unaudited, no mainnet.
- Escrow factory deploy path (branch `fix/escrow-factory-deploy`, fork-simulated
  only, nothing broadcast): `DeployEscrowFactories.s.sol` deploys one factory
  per stablecoin asset after the pool deploy (Base Sepolia USDC id 2 + MockUSDG
  id 3; Robinhood testnet MockUSDG id 3), pool/token from env, Poseidon5
  reused-or-deployed with pinned codehash + test-vector check, tag commitment
  derived in-script, optional BatinNames (default off; names canonical on Sei).
  `DeployCctpShieldWrapper` takes `BATIN_POOL` from env (legacy pool hardcode
  removed) with a pool-asset preflight. Stale TS escrow deploy script updated
  to the 6-arg factory constructor and per-asset env config.

## Unreleased (branch `fix/contract-freeze-audit`) — Contract freeze audit

- ASP removed from pool (instant shield, no pending/approve/refund);
  named Params constructor with deploy guards, min deposit, constructor
  security notice; escrow view-key-bound with signed sunset/cap escape;
  BatinNames domain-separated replay-proof signatures; CCTP wrapper
  mint-and-hold on bad hook (never strands a burn); SDK escrow pin/ABIs
  regenerated (shield addresses change — new generation only); relayer
  accepts 12-signal txs; DeployMainnet script with hard assertions
  (not run). Checklist: docs/mainnet-freeze-checklist.md. Testnet only,
  unaudited, no mainnet deploy.

## 2026-12-21 (preview) — Landing screens in Android device frames

Branch `feat/device-frames`. Preview only.

- Welcome, home and receive screens on the landing now sit inside real
  Android device frames: dark bezel, side buttons, status bar with
  punch-hole camera, signal/wifi/battery icons, gesture bar, rounded
  screen corners and soft shadow. Screen content unchanged, balances
  still hidden.

## 2026-12-21 — Repo presentation updated

- README now leads with the settlement-layer positioning, batin.online,
  six testnets, shield address/links/business/SDK, and depth-27 code
  merged but pools not live. Removed Sei-only framing from the top.
## Unreleased (branch `feat/nonupgradeable-migration`) — Non-upgradeable core locked

- Decision: core pool non-upgradeable, no admin key. Powers table and
  migration flow in `docs/non-upgradeable-migration.md`.
- Pool gains immutable `depositsCloseAt` sunset: after it shield reverts,
  approve/refund/transact/emergencyExit untouched (tested). Beta pools
  set a close date; extending life means successor pool + migration.
- Constructor rejects zero verifier/usdc/aspPoster and past sunset.
- CCTP wrapper rescue capped at held (minted-not-shielded) USDC; other
  tokens rejected. ShieldVault carries do-not-deploy-mainnet notice.
## Unreleased (branch `fix/escrow-drain-audit`, not deployed) — Escrow drain fix

- Critical: escrow sweeper fee is now reserved in the escrow and claimable
  only after pool approval; refund is timelocked 7 days and restores the
  gross amount (fee forfeited). Pre-fix sweep/refund loop drained 50 of
  100 USDC in the PoC; regression loop now extracts 0.
- Shield charges the leaf fee (was a free leaf-insertion path); escrow
  sweep, CCTP wrapper, and ShieldVault forward it.
- Pool caps measure internal backing, not raw balance, so donations and
  locked leaf fees cannot block shields.
- Scanner: every ciphertext candidate per commitment is tried, so a
  duplicate commitment with garbage ciphertext cannot hide the legitimate
  note (no dedicated regression test yet).
- App/docs copy: old EVM shield addresses (standing, fresh, rotated) are
  no longer shown, copied, or shared, and fresh/rotated old addresses
  cannot be made in the app. Receive/Add/Home/Settings show a paused
  warning plus the backup address; copy says old addresses are vulnerable,
  saved/shared ones must not be reused, and rotating within the old
  factories does not help — share the new address once fixed factories are
  deployed. Stellar's operator-swept shield address is unchanged, and the
  watcher registration stays so arrivals at old addresses keep sweeping.
  Landing, public docs, README and repo docs carry the same warning; the
  old factory table is labelled retired/vulnerable.
- Remaining SDK/solver follow-ups and redeploy requirements in
  docs/escrow-drain-audit-fix.md. Nothing deployed, so the live app still
  publishes the old addresses until this branch ships.
## 2026-12-21 (branch, not live) — Phase B integrated + emergency exit UI

Branch `fix/phaseb-exit-ui` from main `302c2df`: the three Phase B commits
(`audit/phase-b-app-api`, based exactly on main) cherry-picked with no
conflicts, then the exit UI on top. Preview only; nothing merged, nothing
deployed to production. Tests: web 73, solver 91, MCP 17, SDK exit 4;
typecheck clean (web, solver, MCP).

- Emergency exit screen (More / Settings / Withdraw footer): prove
  on-device, submit yourself from your backup address. No ASP, no solver,
  no relayer — only the chain RPC and a little native gas. Fee 0, full
  amount lands. $1 drill chip and Exit-max (two largest notes) included;
  repeat exits for more notes; pending deposits point at refund instead.
- Honest per pool: today's legacy pools have no `emergencyExit()`, so the
  screen calls it a plain self-submitted withdrawal and warns a full tree
  would block it. On a 12-input pool (`variableOutputs`) an exact exit
  routes to `emergencyExit()` automatically. Stellar: no exit path yet,
  said plainly. Normal withdraw/send/claim paths untouched.

## 2026-12-21 (branch, not live) — Attacker audit phase B fixes

Branch `audit/phase-b-app-api` from main `302c2df`. Preview only; nothing
deployed, nothing merged. Proven findings fixed with tests:

- Shield-address registry: register/fresh/expire/rotate and receipts now
  need the receiver's view-key signature. Before, anyone who knew a public
  batin1 address could rotate/expire/fill that person's shield addresses
  and read their sweep receipts. Slot/registry caps added.
- Checkout: status needs the session secret, one shield receipt pays for
  exactly one session, detection webhooks are HMAC-signed
  (key = sha256hex(webhookSecret)), exact amount parsing, public-https
  webhook targets only. Detection needs `SOLVER_RECEIPTS_SECRET` on both
  the web deployment and the solver.
- Merchant request manual pay: the EVM address shown is now the escrow
  derived from the receiver on the payer's device, not the unsigned
  address inside the link (swappable by anyone re-sharing it).
- Payslips are signed by the employer's view key; unsigned slips are
  labelled unverified (the checksum alone was forgeable).
- Solver proxy per-client rate limit + forwarded client IP
  (`SOLVER_TRUST_FORWARDED_FOR=1` on the solver); rate-limit key uses
  platform IP, not a spoofable first X-Forwarded-For hop.
- Base/Stellar relay sponsored-send daily caps + in-flight nullifier
  refusal; gas-drip reservation race and daily cap.
- MCP agent escrow: release is claimed before paying (double-release
  race), expiry hours bounded, recipient validated at create.
- Event archive `?extend` is rate-limited.

## 2026-12-21 (preview) — Same vision inside the app

Branch `feat/frontend-sell-batin`. Preview only, copy only.

- First screen now leads with "Money moves publicly. Batin gives it a
  private destination." and names Batin a private payment and settlement
  layer for people, businesses, and applications; shield address named.
- Home balance is the "Private settlement balance"; networks are
  "Settled by network"; empty state points at the shield address.
- Receive tabs name the shield address directly; request tab is
  "Collect with a link or QR."
- Till, checkout, sales and settings copy uses settlement language:
  customers pay from any wallet, sales settle in the private balance.
- Not changed: contracts, SDK, keys, addresses, or any money flow.

## 2026-12-21 (preview) — Landing sells the facts

Branch `feat/frontend-sell-batin`, from `fix/hero-app-screen`. Preview only.

- Hero keeps "Paid in the open. Kept out of sight." and now says plainly:
  receive USDC privately, payment links anyone can claim on their chosen
  chain, passkey instead of a seed phrase, live on six testnets. Two clear
  actions: Try the testnet app, and How it works.
- "What Batin does" section in Godwin's words: money moves publicly,
  Batin gives it a private destination; a private payment and settlement
  layer for people, businesses and applications, live across six
  testnets.
- Proof strip straight after the hero: the six chain logos and names
  (MockUSDC named on Elysium and BNB), shield address first (share one
  address, USDC from any wallet shields into the private balance), then
  passkey wallet, payment links/QR, till/POS, checkout SDK,
  payroll/payslips.
- The real welcome, home and receive screens shown early, redrawn from the
  app with balances hidden. No invented balances, names or amounts; the
  link and till demos are labelled as demos, and the till starts empty.
- Sections named For people, For businesses and For developers.
- Honesty section split into "Live today on testnet" and "Not ready yet":
  unaudited, MockUSDC, Stellar operator-swept, phone registration off, no
  fiat cash-out, depth-27/mainnet not live. Trust list kept.
- Not changed: contracts, circuits, SDK, keys, addresses, money calls, or
  the hero fixes from `fix/hero-app-screen`.

## 2026-12-21 (preview) — Hero and app first screen fixes

Branch `fix/hero-app-screen`, from live `d849d06`. Preview only.

- Hero slip now starts fully below the fixed header and fades in, so it
  never crosses "Testnet, not audited" or "Open app" on desktop or phones.
- The dipped copy of "Paid in the open." sits exactly under the ink copy in
  the second line's colour, clipped along the same wave samples, so the
  descender of "open." reads as one letter split by the surface.
- "Follow one payment" step labels sit on the section ground above the
  rule; the arc passes behind the words instead of striking through them.
  Pinned section shortened (380vh to 340vh).
- App welcome names the money and networks: "USDC on six testnets: Sei,
  Base, Stellar, Elysium, BNB and Celo. MockUSDC on Elysium and BNB."
  Restore lines up with Start's straight edge.
- Not changed: contracts, circuits, SDK, keys, addresses, money calls.
## 2026-12-21 (preview) — Emergency exit + variable insertion

Branch `feat/emergency-exit-variable-insertion` (from `feat/depth27-antispam`
81ddbbf), merged to main 2026-12-21 by Godwin approval with base64 circuit
artifacts for now. No depth-27 pool deployed; live pools remain depth 20.
Details: `docs/emergency-exit-variable-insertion.md`.

- Circuit gains a 12th public input, `outputCount` (0/1/2 leaves inserted;
  outputs past the count proven zero-amount). 16,002 constraints at depth 27.
  New pools only; deployed depth-20 pools keep the legacy 11-input circuit.
- Emergency exit: `BatinPool.emergencyExit` withdraws inserting no leaves,
  so a full tree cannot lock notes in. No leaf fee; relayer fee still works;
  usable any time (exact unshields route here). SDK `planExit` +
  `BatinWallet.emergencyExit`; no web UI until a 12-input pool exists.
- Variable insertion: shields and change-unshields insert one leaf instead
  of two; private transfers/claims pad to two by default (exact-spend shape
  stays hidden, unpadding is opt-in). Tree inserts at any index
  (`_insertLeaves`, fuzzed vs sequential + naive root); leaf indices are no
  longer even pairs. Approve binds each deposit's count in its hash.
- Stellar parity designed only: deployed Soroban pool stays 11-input/depth
  20 with no exit until its redeploy.
- Testnet artifacts regenerated (phase-1 ptau reused, fresh single-party
  phase 2). Not mainnet-ready: ceremony, audit and first testnet deployment
  of a 12-input pool still ahead.
## 2026-12-21 (preview) — Audit + ceremony + mainnet freeze planning

Branch `docs/audit-ceremony-freeze`, based on `feat/depth27-antispam`
(`81ddbbf`), merged to main 2026-12-21. No pool deployed. Planning documents only: **no audit has started and no ceremony
has run**, and mainnet stays NO-GO.

- `docs/mainnet-freeze-checklist.md`: design/circuit/code/deployment freeze
  definitions, binary go/no-go gates G1–G23, migration triggers at
  50/70/90% pool fill, leaf-fee guidance and sponsor rate-limit
  requirements, ASP/escrow/solver/relayer launch shape, incident/pause/
  emergency-exit rules (there is no pool pause), freeze record template,
  and open decisions D1–D15 for Godwin.
- `docs/threat-model.md`: actors can/cannot table (observer, link holder,
  relayer/sponsor, ASP, escrow sweeper, legacy ShieldVault operator,
  solver, CCTP/Circle, wrapper rescue owner, setup operator, website host,
  archive/RPC, directories, backup store, device compromise, validators),
  attack paths, Stellar-specific risks, accepted out-of-scope items.
- `docs/trusted-setup-ceremony-plan.md`: Perpetual Powers of Tau Phase 1
  (hash-checked, power vs constraint count), Phase 2 with at least 10
  independent contributors, drand beacon committed in advance, per-step
  verification, independent transcript verification, artifact hash
  manifest/distribution, verifier deployment checks.
- `docs/audit-scope.md`: Track A (circuits, EVM contracts, Stellar pool —
  source is outside this repo today, a blocker) gating the ceremony, and
  Track B (SDK, app, solver, relayer/ASP, escrow/checkout/phone/handle/
  agent escrow, infrastructure) gating launch, with invariants and
  evidence rules.
- Contradictions fixed while cross-checking: `packages/circuits/build/`
  binaries are still depth 20 beside the depth-27 vkey (real depth-27
  wasm/zkey are base64-only on the preview branch); architecture chain
  list and shield-address shape; Spec §6 leaf-fee `msg.value`; sponsor
  open item now that the dummy-only ban exists in the candidate; phone
  proof ~13s accepted for now with the <8s target recorded as not met.

## 2026-12-21 (preview) — Depth 27 + anti-spam, phase 1

Branch `feat/depth27-antispam`, merged to main 2026-12-21. No pool deployed;
live pools remain depth 20 testnet. Details: `docs/depth27-antispam.md`.

- Mainnet-candidate circuit `JoinSplit(27)`: 67,108,864 two-output
  transactions per pool (depth 20: 524,288), 15,997 constraints (was
  12,606), same 11 public inputs. Deployed testnet pools stay depth 20;
  their artifacts moved to `packages/circuits/legacy-depth20/` and the web
  build keeps serving them to the live app.
- Dummy-only private spends banned in-circuit (`publicAssetId = 0` requires
  real input value) and refused by the SDK builders. Shield keeps dummy
  inputs; unshield already needed real inputs.
- `BatinPool.leafFeeWei`: immutable per-transact native anti-spam fee,
  paid by submitter/relayer/sponsor, locked in the pool, identical for
  every private transfer (leaks neither asset nor amount). Guidance:
  at most ~0.001 USD equivalent; deploy scripts read `LEAF_FEE_WEI`
  (default 0, testnet). Dust recycling now costs real money per leaf pair.
- SDK depth plumbing (`LEGACY_TREE_DEPTH`/`MAINNET_TREE_DEPTH`, per-pool
  `depth` options, deployment `treeDepth`). Depth-27 testnet artifacts and
  verifier regenerated with the single-operator setup script; mainnet
  still needs the ceremony.
- Designed, not implemented: variable insertion (skip dummy-output leaves)
  and a no-insertion emergency exit. Both need circuit/public-input
  changes and must land before the ceremony freeze.
- Phone proof time: Godwin's phone measured depth 27 at median 13.97s,
  cached rerun median 14.40s, on the first bench page (main thread,
  artifact URLs re-read each run). Prover optimisation followed: worker
  proves with artifacts in memory and witness/prove timings split, warm-up
  compiles the circuit wasm, and `/bench/prove` now measures depth 20 vs
  27 through the real worker (interleaved, load/witness/prove split, plus
  a 4-thread depth-27 option). Target: warmed proof under 8s on his
  phone. Details: `docs/depth27-antispam.md`.

## 2026-12-21 — Stellar event archive actually persists

- Cause of the frozen archive (stuck at ledger 6281462 since Dec 16):
  production used the file store, whose writes on Vercel's read-only
  filesystem went to a per-instance tmpdir and were lost, so the daily
  extend cron looked fine and saved nothing.
- File store now refuses that fallback on the production deployment (loud
  500, not a quiet 200). Blob store starts from the bundled seed when empty
  or older, so moving to Blob continues the history.
- New `.github/workflows/stellar-archive.yml` keeps a git copy of the
  archive daily, independent of Vercel. Details: `docs/stellar-event-archive.md`.

## 2026-12-21 (preview) — Fewer ways in, one of each

Same branch, `design/brand-app`. Godwin chose to cut before merging.

- Receive has three tabs: Any wallet (one shield address per network, copy
  and status only), Batin (batin1 address and @name), Request (one QR or
  link for an amount). Address rotation, the backup address and faucets moved
  to Settings, where they still work. Tag links can't be made any more; an
  existing one stays shareable from Settings.
- $handle and phone moved from More to Settings, under Experiments. Pay asks
  for an @name or a batin1 address; it still reads a $handle or number.
- Business mode: More has "Switch to business". The tabs become Till, Sales,
  Checkout, Payroll and Wallet. /pos and /checkout open in it.
- Payments and moves show "Working on it…" with one bar; the engine's steps
  sit behind Details. Labels like "Public deposit" and "Deposit #13" are gone.
- Activity is one list, with "Arriving" and "Links not claimed yet" above it
  only when something needs you. The chain filter wraps instead of squeezing.
- Home: quick actions Pay, Receive, Request, Scan. An empty balance shows the
  faucet once, then goes away.
- Wide screens: content is centred. The welcome is a split screen from 960px.
- Not changed: contracts, circuits, SDK, keys, addresses or any money call.

## 2026-12-21 (preview) — The app takes the landing's brand

Branch `design/brand-app`, built on `samy-redesign`. Preview only, not on main.

- Wallet re-themed: sky top bar and tab bar, oxblood private balance with the
  diamond and an "Only you" mark, Alegreya Sans everywhere, pointed primary
  buttons, square hairline cards, diamond quick-action keys and progress dots.
  Night mode is the oxblood side.
- New "The chain sees / Only you see" panel on Receive, Pay and the till.
- Receive opens on "From any wallet": one network picker, one shield address
  with Copy. "From Batin" holds the batin1 address, your @name, and requests.
  Long per-chain paragraphs cut to one line.
- One name per idea: shield address (any wallet), Batin address (from Batin),
  @name. $handle and phone moved to More, under Experiments. "Funding account"
  is now the Sei backup address. Note merging shows as "Get it ready".
- Activity: finished deposits no longer listed twice; notes moved into a
  closed section; "Added automatically" replaces the cut-off label.
- /pos and /checkout open on their own welcome, not the personal one.
- Passkey start: Cancel and "Use a passphrase" while waiting, with a hint
  after 15 seconds. `createPasskey` takes an abort signal for this.
- Em dashes removed from app copy; Sei-only link previews fixed.
- Not changed: contracts, circuits, SDK, key and address derivation, any
  money-moving call. Step ids and engine error text unchanged.

## 2026-12-19 — Landing page redesign

- New landing page at `/`: one scene cut open at the waterline. Public
  activity sits above the line, sealed notes below it. Sections: hero demo,
  one payment followed through five steps, payment link demo, payslip, till
  and checkout, SDK, limits, the name. Demos are labelled; no money moves.
- Copy rechecked against `docs/capability-matrix.md`, the privacy limits and
  the threat model. The old page implied cross-chain claims hide the amount;
  they do not, and the new page says so.
- Own layout in `app/(landing)`; docs, metrics, status, brand and the wallet
  keep their look. Styles only the old page used are gone from `globals.css`.
- Not changed: contracts, SDK, API routes, the share image.

## 2026-12-18 — Permissionless relayer + escrow shield

- Godwin's call: no required operator. New `EscrowShield` CREATE2 escrow
  per (ownerPub, slot) on all five EVM testnets: address derived on-device
  (no server call, works offline), anyone can sweep into the pool for a
  fee capped on-chain at 2% / 1 USDC, note bound to the receiver by an
  on-chain Poseidon5 commitment check — a sweeper cannot redirect funds.
  Old operator vaults/EOAs keep forwarding; Stellar shield stays
  operator-swept testnet (no CREATE2). Factories + proof txs:
  `deployments/escrow-shield.json`, design: `docs/permissionless-relayer-escrow.md`.
- Proof on Base Sepolia with a fresh non-Batin sweeper/relayer key:
  client-derived escrow matched factory, anyone-sweep landed, receiver
  scan verified, deducted-mode unshield relayed for a proof-bound fee.
- Withdraw review gains the exact-amount toggle (exact recipient amount
  vs fee deducted) where a relayer fee applies; fee/recipient are
  proof-bound, anyone can relay (`packages/relayer` is the open
  implementation), self-submit remains the fallback.
- Honest remainder: ASP approval is still an operator step (delay-only),
  private transfers carry fee 0 in-pool until the next circuit version.

## 2026-12-18 — Withdraw balance strip layout fix

- Godwin's screenshots of the unified withdraw showed the balance strip as
  colliding inline text ("Private Base balance2 notes · up to 40 at
  once40 USDC", icon overlapping the title). Root cause: the craft flow
  kit components (`BalanceStrip`, `FlowHead`, `StepLabel`, `Summary`,
  camera scan frame) shipped with class names but no CSS at all.
- Fix: real styles in `app.css` — balance strip is one card row on all
  six chains (token+chain mark | title and meta stacked | amount right,
  tabular, wrapping cleanly at 360–430px), summary rows stack instead of
  sitting side-by-side, step labels and the QR scan frame/reticle/hint
  are styled, address input is mono. Class audit across the app found no
  other unstyled layout classes.

## 2026-12-18 — Stale-tab update notice

- Godwin's phone showed the old per-chain withdraw screens (balance cards
  with Send/Add/Withdraw, Stellar send form) after the unified withdraw
  shipped: the tab had been open across the deploy and kept running the
  old bundle in memory. Verified live bundle and GitHub main already had
  the single `WithdrawFlow` form on all six chains.
- Fix: the app compares its baked-in commit with `/api/status` on open,
  on tab return, and every five minutes; a mismatch shows "A new version
  of Batin is ready — Refresh" instead of silently staying stale. Never
  auto-reloads, so a proof or payment in flight is not interrupted.
  Service-worker shell bumped to v8 so old cached shells are dropped.

## 2026-12-18 — One withdraw design system, all six chains

- Withdraw is now a single component (`WithdrawFlow`) for Sei, Base,
  Stellar, Elysium, BNB and Celo: identical layout, steps, logos, amount
  field, destination field, fee line, review summary, tracker, result and
  error states on every chain. Chain differences are data only — assets,
  fee model (Sei relayer fee / sponsor-paid / Stellar quoted fee), address
  format, explorer, execute path. The separate Sei form and the Stellar
  send-form-as-withdraw are gone; Stellar send remains its own screen.
- Deployed as commit `18f0774` first (canonical EVM form + Stellar mode),
  then unified. Solver tunnel restarted; health verified live.

## 2026-12-18 — Withdraw made solid on all six chains

- One canonical withdraw flow per chain family, identical steps everywhere:
  balance strip with sync state, amount with Max, destination with
  paste/scan and cross-format validation, review summary (amount, fee,
  network, what the world sees), tracker, result with explorer link.
  Base/Elysium/BNB/Celo share one form (`Withdraw.tsx`); the four balance
  cards no longer carry clone inline withdraw forms and their Withdraw
  button opens the canonical screen (it was also hidden at zero balance).
- Stellar withdraw now actually opens in withdraw mode (public address
  only, no link/private modes) — the mode existed but was never passed.
  Sei gained the review step and scan/paste destination field.
- Split-note amounts now say so up front on every chain with a Combine
  path, instead of a bare "up to X at once" error after tapping.
  Shared validation in `lib/wallet/withdraw.ts` with unit tests.
- Sponsor/relay calls and receipt waits are time-bounded: a dead tunnel or
  slow RPC now fails plainly with the transaction hash and "check Activity
  before retrying" instead of hanging the tracker forever.
- Proof (testnet): unshield 0.1 USDC from the Celo smoke wallet through the
  solver celo-relay exactly as the app does — tx
  `0x761ccb162b2b104efe7085562d6041639d541180209f788a3113f5ecd0bc4bc5`,
  private 0.6 -> 0.5, fresh recipient 0 -> 0.1 USDC verified on-chain.
  Solver/tunnel had died again and were restarted for this batch; stable
  solver hosting remains the mainnet fix, watchdog stays off.

## 2026-12-18 — Base sync stall fix

- Base balance sync appeared to stop: the Base event archive was ~295k
  blocks behind because extending it through the official Base Sepolia RPC
  (200-block `eth_getLogs` cap) timed out before writing, leaving phones
  ~1,500 tiny ranges to fetch. Base now reads via PublicNode
  (10,000-block ranges, verified live) for client sync and archive extend;
  archive leaves remain root-verified on-device before adoption.

## 2026-12-18 — Celo Sepolia pool + agent payments (smoke-proven)

- Sixth testnet pool deployed: Celo Sepolia (11142220) at block 44304227,
  pool `0x4451f9364AC7CF3f4a1791b6C613F471A969AB45`, ShieldVaultFactory
  `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, holding **real testnet USDC**
  `0x01C5C0122039549AD1493B8220cABEdD739BC44E` (6dp, verified on-chain) —
  no MockUSDC, and it counts in the unified USDC total like Base. Godwin
  claimed 20 USDC from the Circle faucet and 1 CELO from Google's faucet.
  Smoke PASS (`packages/e2e/scripts/celo-smoke.ts`): shield 1 USDC
  (tx `0x9ca2a934…83771e`) -> ASP approve deposit 0
  (tx `0x05d63908…2e313`) -> private balance 1 -> unshield 0.4 to a fresh
  address (tx `0x039d97ad…0724`), private left 0.6. Full record:
  `deployments/celo-sepolia.json`. Solver inventory is the remaining
  faucet USDC; no CCTP route to Celo verified, solver trust disclosed.
- MCP agent payments are chain-selectable: `BATIN_CHAIN=sei` (default,
  SEI+USDC) or `BATIN_CHAIN=celo-sepolia` (USDC only, SEI refused plainly)
  with `BATIN_RELAY_URL` pointing at the solver celo-relay. Escrows, daily
  limits, invoices and spend records carry their chainId, so a Sei escrow
  cannot release on Celo or the reverse. x402 requirements for another
  chain are refused.
- Prezenti Frontier (deadline 29 Dec 2026) requires a Celo **mainnet**
  deployment plus ERC-8004 and Self Agent ID; this testnet work is
  preparation only, not eligible yet, and nothing has been submitted.

## 2026-12-18 — Optional rotating shield addresses

- The shield address is now explicitly a **standing address** for long-term
  senders, with a plain warning that payments to it are linkable.
- Optional **fresh shield addresses** per sender/request (label, 30-day
  default expiry, max 24 active) on all five chains; watcher sweeps every
  slot. Expire or rotate the standing address any time — old addresses
  keep forwarding into the private balance, never stranded.
- Shared anonymity pool design written (`docs/shared-anonymity-pool.md`):
  one logical note tree/nullifier set, per-chain vault backing, mainnet
  fewer-chains-first. Design only, not built.

## 2026-12-18 — Private payroll + payslips

- Payroll is no longer Sei-only: batch-pay a team from private Sei, Base
  Sepolia, Stellar, Elysium (MockUSDC) or BNB (MockUSDC) balances, with
  real chain logos in the selector, review and run cards.
- Employees are reached by $handle (name confirmed before paying),
  verified +phone, batin1 address, or blank for a claim link — no wallet
  needed first. Phone registration stays off in production until SMS;
  payroll lookup reads verified numbers only.
- Every paid person gets a payslip showing only their own pay (employer,
  period, amount, chain, date, tx). Share link carries the payslip in the
  URL fragment with a checksum; /payslip renders it, print/PDF and copy
  text included. Staff cannot see each other's pay; amounts stay hidden
  on-chain, so the payslip is the employer's issued record.
- Payroll payments log to Activity with their chain.

## 2026-12-18 — Phone number hijack fix (live on batin.online)

- Anyone could point a phone number at their own address: `start` saved it
  before verification, lookup returned it, and the code came back to the caller.
- Pending registrations are now stored apart from verified ones; lookup reads
  only verified. Codes are bound to the requesting address, expire, allow
  5 guesses and work once.
- Registration is off until real SMS exists (`BATIN_PHONE_DEV_CODES=1` enables
  on-screen codes outside production).
- Directory moved to `phone-directory/v2`; old entries are not trusted.

## 2026-12-16 — Five-tab consolidation (traditional payment app shape)

- Navigation is now five intents everywhere (sidebar, drawer, phone tab
  bar): Home, Pay, Receive, Activity, More. Add/QR-cash tabs and the
  13-item sidebar are gone; sub-screens light up their parent tab.
- Home: private balance, Add money / Withdraw, Quick actions
  (Pay/Receive/Scan/Request), Services (Business/Cash note/Payroll/
  Checkout), money by chain. No activity list on Home.
- Pay: one flow — $handle, phone number, @name, Batin address or payment
  link in one field, name confirmation for handle/phone, Scan QR, recent
  people, other ways (payment link, cash note, public wallet).
- Receive: QR first, anyone-can-pay copy, request amount, share; shield/
  deposit addresses under Advanced. Duplicate merchant buttons removed.
- More: Business (POS, merchant dashboard, checkout, payroll), identity
  ($handle, phone), cash notes, backup/settings, docs, lock.
- All features and deep links preserved (/pos /checkout /phone /handle
  /merchant open in-shell, breadcrumbs now More / tool).

## 2026-12-16 — Navigation wiring for merchant tools

- POS, checkout, phone, $handle and merchant dashboard are in-app wallet
  views inside the shell (sidebar + bottom tab bar), opened from Receive
  without leaving the app; header back button and Receive breadcrumb on
  each, back always lands on Receive.
- Deep links (/pos /checkout /phone /handle /merchant) open inside the
  same shell at the right view; sidebar gains POS/dashboard/handle/phone.
- /request and /c audited: standalone guest entry by design, wallet exit
  links present; claim header back intentionally omitted so a tap cannot
  lose an unclaimed link.

## 2026-12-16 — Handle, checkout paid detection, merchant dashboard

- $handle directory (`/handle`, `/api/handle/v1`): claim a handle linked to
  passkey wallet, payer sees display name and confirms before paying,
  reserved names blocked, first claim wins, claim secret for updates.
  No SMS spend.
- Checkout paid detection: solver records shield-sweep receipts
  (`/shield-receipts`); checkout session with receiver+amount flips to
  paid from on-chain shield deposit alone, webhook fires with tx proof.
  mark_paid remains authenticated fallback.
- Merchant dashboard (`/merchant`): today sales, pending vs paid,
  POS/checkout/request payments one list, copyable receipts, staff view
  hides totals; balance never shown.
- Limits: testnet unaudited, operator sweep trust, detection covers
  shield-address sweeps (private Batin-to-Batin checkout payments still
  matched receiver-side), tunnel rotates manual redeploy.

## 2026-12-16 — Landing, in-app copy and docs truth pass

- Landing: five chains (BNB added, real logos), shield address as the
  headline receiving flow, payment requests with connect-wallet, claim
  links/QR cash/recourse, passkey cloud backup, address validation,
  token-not-launched status. Removed four-chain, no-QR-codes and SEI-mock
  copy.
- In-app: footer, onboarding, Records chain list, delete-wallet backup
  copy and logo attribution aligned to current truth.
- Docs site: introduction, FAQ, quickstart, payment requests and status
  rewritten (five testnets, shield address, guest requests, WalletConnect
  deferred, no token). README, architecture, capability matrix and
  payment-requests docs updated with shield design/trust, validation,
  Activity backfill and Stellar archive paging/daily extend.

## 2026-12-16 — Sei + Stellar shield proven live; Activity deposit backfill

- Godwin's 20 USDC to his Sei shield address swept + ASP-approved
  (shield tx efafec2c, deposit #14, approve tx 213056b9) after fixing:
  watcher per-sweep timeout (one hanging RPC blocked all sweeps), Sei
  shield proof sync via events archive (RPC prunes old logs), sweep gas
  top-up 0.0405 -> 0.055 SEI, ASP poster refilled 0.5 SEI from solver.
  Failed ASP approvals now persist and retry every sweep cycle.
- Stellar shield proof PASS: plain transfers 0.3+0.2 USDC to shield
  account, watcher swept, receiver private 0.5 offline. Root cause of
  stale sync: Soroban getEvents bounded-window short pages in BOTH
  archive and wallet fetchers; both now page cursor TOID to tip.
  Archive rebuilt 93 events/32 leaves rootMatches, CRON_SECRET set in
  production so daily extend works.
- Activity: chain deposits (auto-shield, shield-address sweeps, restored
  wallets) backfill into the encrypted feed on every sync, deduped by
  deposit marker; Base deposit #6 and Sei deposit #14 appear on next sync.

## 2026-12-16 — Shield address on all five chains + strict address validation

- **Sei shield address**: per-user operator EOA derived from the solver
  seed (factory deploy costs ~0.05 test SEI at Atlantic-2's 50 gwei base
  fee; float consolidated from test wallets to 0.0402 SEI). Plain USDC
  in, watcher tops up sweep gas, approves + shields to the receiver,
  ASP approval via the web route. Same operator trust as the vaults.
- **Stellar shield address**: per-user operator account derived from the
  solver seed, friendbot-created with USDC trustline at registration;
  watcher shields to the receiver and ASP-approves, receiver offline.
  Soroban forwarder is the mainnet shape; this is the honest testnet
  operator sweep, stated in code/docs.
- **Shield primary everywhere**: Sei (FundingCard) and Stellar cards now
  lead with the shield address like Base/Elysium/BNB; fallback public
  deposit address secondary. Loading/error/retry shown, never silently
  hidden when the solver is down.
- **Address validation**: strict per-chain validation in
  `apps/web/lib/wallet/address.ts` — EIP-55 checksum, Stellar StrKey
  checksum, exact length, zero address, cross-format rejection in plain
  words (EVM address on Stellar is blocked), paste/QR URI
  parsing. Wired into withdraw/claim/solver-claim/Stellar forms, the
  wallet engine, and solver payout destinations. Regression tests in
  `address.test.ts` (8) + stellar-adapter tests.
- Limits: Sei sweep float needs faucet refill (Sei faucet + Circle USDC)
  before Godwin's live test; Sei/Stellar shield proof pending that
  refill and Stellar archive freshness. WalletConnect still deferred.

## 2026-12-16 — Deposit tracker persistence + shield address visible

- **Tracker never vanishes**: deposit state persisted across tab switch /
  reload / page kill, restored on mount, reconciled on
  visibility/focus/pageshow return. A shield that landed in the pool but
  whose ASP approval was interrupted is found by pending-deposit scan
  (depositor match, Base/Elysium/BNB) and approval finished automatically
  by deposit id; status shows on home banner + Add card until Private.
  Godwin's stranded 20 USDC Base deposit #6 approved, private.
- **Shield address primary**: Add/Receive cards on Base/Elysium/BNB now
  lead with "Your shield address" + copy — plain-send USDC from any
  exchange/public wallet, auto-shields receiver-offline from 0.5 up.
  Old public deposit address is a labeled secondary fallback.
- Proof: `packages/e2e/scripts/tracker-recovery.ts` PASS (BNB testnet,
  shield 0.6, approval skipped, recovery scan + id-only approve,
  private balance 0.6). Steps tracker layout fixed on phone.

## 2026-12-16 — Payment requests / merchant receive

- **Merchant requests v2**: anyone asks to be paid (amount USDC, purpose,
  reference, expiry) via QR/link bound to their batin1 address; payer scans,
  amount pre-filled, pays from Sei/Base/Elysium/BNB private balance, lands
  in receiver's private balance automatically, withdraw after. Guest flow
  `/request`: form first, one passkey tap creates claim identity, QR
  appears — no wallet/balance/onboarding first. Payer-driven shop flow:
  Send-link QR shown for camera scan, claim creates shopkeeper wallet.
  Request list/status/receipt in Receive + Activity; expiry refused by
  payer app; v1 requests still pay. No circuit change. Proof Base Sepolia:
  fresh receiver request 0.5 USDC (SHOP-42) paid tx
  `0x7afbfa2e87745585b5a942928d688cec7029550ae95d4603d71648f674bb3181`,
  receiver private balance 0 -> 0.5, expired request refused.
  `docs/payment-requests.md`, e2e `packages/e2e/scripts/merchant-request.ts`.
- **Deposit onboarding copy**: "Your address, but private — you don't send
  money to Batin, you send to your own address and it shields itself"
  across Add/deposit/Receive/Settings, honest public-until-shielded copy.
  Auto-shield already worked all chains; no backend change.
- **Product thesis adopted** into BATIN_CONTEXT §2 (private money, open
  payments; recipient-first distribution; P0 reliability before pillars;
  offline P4) with Batin edge: recourse, ajo/esusu, local-currency
  Africa-first, receiver choice, deposit onboarding.

## 2026-12-16 — BNB Chain pool

- **Encrypted activity sync + lock-screen escape**: device activity log
  (links sent/take-back, QR notes, deposits feed) now syncs ciphertext-only
  via `/api/activity-sync/v1` (same private Blob store as passkey backup,
  separate prefix). Sealed with HKDF domain-separated keys derived from the
  wallet seed (the material passkey backup seals; present on every unlock
  and append, unlike a PRF output). Union merge on unlock/restore and every
  append, deduped by kind+chain+tx hash, richer copy wins, 200-entry cap,
  192 KiB ciphertext ceiling, write-token bound on first write. Fixes
  restored-on-laptop wallet showing empty Activity. Best-effort: offline
  never blocks the wallet. Lock screen gains "Restore a different wallet"
  (all shells) with honest replace warning. SDK tests cover round-trip,
  wrong seed, tamper, merge, cap.

- **BNB Chain testnet (97) live**: Godwin claimed 0.1 tBNB (Telegram bot);
  MockUSDC + verifier + pool deployed block 148706406 (pool
  `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, MockUSDC
  `0x6A57A748771f2d499E4B499B51075feB382218A2`, caps 1 BNB/500 MockUSDC).
  Smoke proven real proofs: shield 1, ASP approve, unshield 0.4 to fresh
  address, 0.6 private left. Publicnode RPC (dataseed rejects wide log
  ranges). Wired SDK + solver bnb-relay/private-bnb (solver-inventory
  landing, fee 0, CCTP doesn't serve BNB, honest trust) + web UI behind
  NEXT_PUBLIC_BNB_ENABLED (MockUSDC row never in total, Add auto-shield
  tracker, Send/Withdraw/QR/Activity/claim choice). Typechecks clean.
  Production deploy batched (Vercel daily quota).

## 2026-12-15 — multi-chain day

- **Activity phone fit + BNB prep (night)**: Activity filter chips now scroll
  neatly, rows truncate/wrap with no horizontal overflow at 360–430px.
  BNB Chain testnet (97) prep in-repo: SDK chain def, web flag (off),
  official BNB logo asset, DeployBnbTestnet script + MockUSDC in src,
  deployments/bnb-testnet.json. Script proven on local anvil chain 97
  (deploy complete). Pool NOT deployed: dev wallet 0 tBNB, faucets gate on
  mainnet balance/API key/captcha/Telegram — one tBNB claim unblocks.

- **Activity chain logos (night)**: every Activity item now carries the real
  token logo with chain badge (feed, deposits, links/QR sent, notes),
  direction icon as mini-badge, filter chips show chain logos, empty state
  shows the four chain marks. Godwin spotted Activity was the one surface
  without logos.

- **Home USDC-only (night)**: native SEI/XLM rows removed from home asset
  list (USDC per chain + Elysium MockUSDC test row only); native private
  balances still shown as secondary lines in chain detail so funds are
  never invisible.
- **Real chain logos (night)**: letter badges replaced with official
  Sei/Base/Stellar/Elysium logos (Trust Wallet asset registry; Elysium via
  ethereum-lists chain icon registry) in public/chains/, nominative use.
  ChainMark renders the logo everywhere (asset rows now token logo + chain
  badge, chain picker, QR selector, claim choice, landing chain strip).
  Text-glyph check replaced with the icon set.

- **QR cash chain selector explicit (night)**: Phase 3 picker was a small
  segmented control defaulting silently to Sei, no balances — Godwin missed
  it. Now step 1 lists Sei/Base/Stellar/Elysium rows with private balance,
  selected state + check, unfunded/too-small chains disabled with reason,
  MockUSDC labeled test money; preselects highest spendable real-USDC chain
  visibly, never moves after user taps. Denominations above spendable
  disabled; make button names the funding chain.
- **Deposit tracker restored (night)**: Received -> Moving to private balance -> Private steps on Add/chain detail/home for Sei/Base/Elysium/Stellar auto-shield, with live substatus (gas/proving/approval), failure + retry. Sei had it; other chains only had plain text.
- **UI Phase 3+4 (night)**: unified Activity across Sei/Base/Stellar/Elysium
  (chain filter, deposits with arriving/approval, links + QR cash with
  share-again and take-back on every chain; Stellar links stored in the
  encrypted device log), QR cash chain picker (fund note from any chain),
  Send source-chain suggestion, phone bottom tab bar, chain marks,
  Payroll/Records/Status/Metrics honest Sei labeling, onboarding
  multi-chain explainer. Deployed batin.online.

- **Speed sweep (night)**: extended-coordinate BabyJub arithmetic
  (mul ~65ms -> ~2.4ms), memoised trial decryption (repeat pool scan
  3.6s -> 0.4ms; cold 7.0s -> 0.68s at 80 leaves), claim find without
  scanning, Base/Elysium event archives, prover warm-up on wallet open,
  parallel sponsor checks. Detail + timings: docs/scan-speed.md.

- **ASP approval fix (night)**: poster gas float exhausted caused generic
  approve reverts (deposit #12); auto top-up from relayer, plain errors,
  no failure caching, refund auto-shield suppression, arriving balance UI.
- **UI Phase 2 (night)**: deposit addresses + public balances + auto-shield
  on all chains incl. Stellar; solver gas drip for Base/Elysium deposit
  accounts; Receive tabs + Settings deposit addresses. Elysium proof:
  drip `0x6e164887`, shield `0x83f5d41d`, approve `0x33667ef9`, 0.6 MockUSDC
  private. Deployed batin.online.

- **UI Phase 0+1 (night)**: unified private balance home (Sei+Base+Stellar
  USDC total, Elysium MockUSDC separate), asset rows + chain detail pages,
  global sync incl. Elysium, no Sei reset on Send/Withdraw, unavailable-chain
  rows, terminology sweep. Deployed batin.online.

- **Production deploy (evening)**: private Base, Stellar, Elysium wiring, QR
  cash + recourse (proof passed: claim, double-claim rejected, reclaim,
  claim-after-reclaim rejected) and docs merged to `main` and deployed to
  batin.online. Testnet pools only.

- **Cross-chain solver (public payout)**: Sei private note → public USDC on Base
  Sepolia, signed quotes, one-time receiving addresses, restart-safe ledger.
  First live claim 5 → 4.90 USDC. Deployed to production batin.online with
  passkey cloud backup (PR #2, merge `c0ae310`).
- **Passkey cloud backup v1**: PRF-sealed seed blob, write-token auth, file
  restore kept. `docs/passkey-cloud-backup.md`.
- **CI fix**: PR #3 merged (`e257fb3`); CI auto-deploy still needs the
  `VERCEL_TOKEN` Actions secret (manual/watchdog deploys work).
- **Private Base claiming**: Base Sepolia pool deployed
  (`0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27`), `CctpShieldWrapper` v1,
  CCTP + Circle forwarding mint+shield proven (3 → 2.94276 USDC private,
  fee 0.05717). SDK/web claim choice, Base balance, sponsored withdraw. Preview only.
- **Quote speed fix**: 51s → ~2–3s (incremental chunked watcher scans, cached
  Circle fee, proxy timeout 90s). Commit `60008a2`.
- **Elysium pool**: bridged test HYPE HyperEVM → Elysium, pool deployed
  (`0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, MockUSDC), smoke passed.
  `deployments/elysium-testnet.json`.
- **Send from Base**: direct shield, private sends, Base-funded claim links;
  Elysium relay. Commit `a5f2dac`.
- **Stellar pool**: Soroban pool deployed
  (`CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5`), Groth16 verify +
  Poseidon native, shield/transfer/unshield proven, CCTP Sei → Stellar private
  claim proven. `deployments/stellar-testnet.json`.
- **Stellar wiring**: SDK port, solver `private-stellar` mode, real web adapter,
  `s1` claim links, shield-into-Stellar, event archive (RPC retention ~7 days).
  Branch `feat/stellar-wiring`, preview only.
- **Wrapper v2 multi-source**: Base wrapper
  `0x0a69AAEe3E0eB235188A549D8bd73AF793433879`, allowlist {Sei 16, Stellar 27}
  fixed at construction; Stellar → Base private claim proven (0.5 USDC, fee 0).
- **QR cash + recourse**: in progress on `feat/qr-cash-recourse` (printable
  bearer notes, take-back until claimed). Not yet proven/merged at this log entry.
- **Hackathon prep**: BNB Chain Privacy + Elysium Precompiles entries prepared,
  nothing registered/submitted yet. BNB pool not deployed (no test BNB).

## 2026-12-15 night — deposit readiness + multi-chain UI

- Stellar deposit auto-setup on Add open; multi-chain home/landing copy.

## 2026-11-27 — Sei pool

- Join-split circuit (12,606 constraints, 11 public inputs) and `BatinPool`
  deployed on Sei Atlantic-2 (`0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D`).
  First pool retired. Single-party testnet setup.

## 2026-11-18 — rename

- "Sei Private Pay" → Batin; repo renamed. Domain-separation labels unchanged.

## 2026-12-16 next-level wedges
- Merchant POS /pos, hosted checkout /checkout + SDK embed + session/webhook API, phone-number identity /phone (hashed directory, testnet OTP), agent escrow pay-on-proof MCP tools. Cash-out design only. No ajo.

## 2026-12-18 — Frontend and brand polish

- Landing, app shell, docs and README: one positioning line (Send normal. Receive private. Claim anywhere.), six chains everywhere, no invented balances or activity amounts in marketing, business tools (payroll, POS, checkout) named plainly, honest testnet/operator trust.
- OG/social cards regenerated (six chains, new positioning; was Sei-only).
- App CSS v4: tab bar, sidebar, focus states, dark-mode tokens, mobile overflow, reduced motion.

## 2026-12-22 — Base64 circuit artifacts removed

Depth-27 wasm/zkey are real binaries in `packages/circuits/build/`
(sha256 7c26260c… / 150be03d…), legacy depth-20 binaries restored under
`legacy-depth20/`, hashes recorded in
`packages/circuits/artifact-manifest.json`. The snapshot-push base64
parts (`depth27-artifacts/*.b64`) and the prepare-assets decode fallback
are deleted; CI now fails if a `.b64` file or decode fallback returns.
Testnet single-party setup unchanged; ceremony set still to come.

