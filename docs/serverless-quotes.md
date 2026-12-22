# Serverless cross-chain quotes (no solver process, no tunnel)

Testnet only, unaudited, Batin-operated — not trustless.

`POST /api/solver/quotes`, `GET /api/solver/quotes/:id` and
`GET /api/solver/chains` run inside Vercel functions
(`apps/web/lib/server/serverless-quotes.ts` +
`serverless-quotes-core.ts`) when configured, reusing the exact solver
state machine and adapters from `packages/solver`. The quote ledger is
one durable CAS document behind the `solver-state.ts` API
(`quotes-ledger`), so the storage backend (Blob today, Supabase
Postgres next) can change without touching quote logic.

Shield-address watching and the Stellar relay are **not** part of this
slice; they still proxy to `SOLVER_URL` when set.

## How settlement is driven (no always-on worker)

A bounded **tick** (≤45s budget, ≤3 payouts, ≤20 watcher scans, writer
lease 75s) reconciles/resumes `paying` quotes, pays due `claim_seen`
quotes, polls the Sei pool watcher once, then pays newly-seen claims.
Drivers, in order of importance:

1. **Quote reads** — `GET /quotes/:id` runs a ≤30s tick inline, so a
   polling receiver drives their own settlement.
2. **Opportunistic** — quote creation and `/chains` schedule a tick in
   `after()` (≤1 attempt / 10s / instance, lease-guarded globally).
3. **Nudge** — `POST /api/solver/tick`, public, rate-limited
   (per-client bucket + 3s global floor). It can only settle
   already-claimed quotes; it cannot direct money anywhere new.
4. **Cron backstop** — `GET /api/solver/tick` with
   `Authorization: Bearer $CRON_SECRET`. Vercel Hobby cron is
   **daily-only**, so this is a backstop for quotes nobody polls, not
   the primary driver. Wiring (parent/integration step, not in this
   slice): set `CRON_SECRET` and add to `vercel.json`:
   `{ "crons": [{ "path": "/api/solver/tick", "schedule": "17 3 * * *" }] }`

If nobody reads, nudges, or crons, a claimed quote simply waits in
`claim_seen`/`paying` — funds are not lost and nothing double-pays,
but settlement latency is bounded by the next driver, worst case the
daily cron. That is the honest zero-cost trade-off.

## Idempotent payout / never double-pay

- One writer at a time: quote creation and ticks hold the same lease;
  reads hydrate fresh and never write.
- The Solver awaits durable persist **before** issuing a quote, before
  the `paying` transition, at every adapter stage/intent patch, and on
  the payout broadcast hash (`Ledger.persist()`). A function killed
  mid-payout leaves `paying` + hash/intent in the ledger.
- Recovery (every tick) reconciles public payouts by tx hash, resumes
  private-base/stellar/elysium/bnb/celo from persisted stage state, and
  **parks** ambiguous cases (`needsReconciliation`) — intent with no
  hash, or `paying` with no hash — for a human. It never blind-repays.
- Adapters carry short serverless timeouts (payout confirm 25s, CCTP
  forward/attestation 15s, receipts 25s) so a tick parks/resumes
  instead of running past the 60s function limit. Private modes may
  therefore take several ticks (attestation, proving, pool sync).
- `Idempotency-Key` header (or `idempotencyKey` body field) on
  `POST /quotes`: same key + same parameters returns the same quote;
  same key + different parameters is a 409. Quote creation waits up to
  25s for a running tick, then returns `503 QUOTES_BUSY` (safe to retry
  with the same key).
- When serverless quotes are configured they never fall through to a
  solver process (two ledgers would split-brain inventory). The one
  exception: `GET /quotes/:id` for an id absent from the serverless
  ledger proxies to `SOLVER_URL` when set (pre-migration quotes).

## Quote modes

| Mode | Runs serverless when | Notes |
| --- | --- | --- |
| `public` | core env set | Inventory payout; chain available only with `INVENTORY_<chainId>` seeded (Base 84532 enabled by default, still needs inventory to be *available*) |
| `private-base` | `PRIVATE_BASE=1` + CCTP key | CCTP Sei→Base wrapper shield; depth-20 + depth-27 proving in-function |
| `private-stellar` | `PRIVATE_STELLAR=1` + CCTP key + both Stellar secrets | CCTP Sei→Stellar; relayer/ASP must be separate accounts |
| `private-elysium` | `PRIVATE_ELYSIUM=1` + inventory + ASP keys | Solver-inventory MockUSDC shield |
| `private-bnb` | `PRIVATE_BNB=1` + inventory + ASP keys | Solver-inventory MockUSDC shield |
| `private-celo` | `PRIVATE_CELO=1` + inventory + ASP keys | Solver-inventory USDC shield (fund the inventory wallet first) |

A mode whose flag/keys are missing — or whose adapter fails to build
(bad key, same Stellar account twice) — gates off with the reason in
`/api/solver/health` (`quoteModes`), and quotes for it return the
solver's 503. Nothing silently reuses another role's key, except the
documented legacy `SOLVER_EVM_PRIVATE_KEY` single-key fallback.
`SOLVER_REQUIRE_SPLIT_KEYS=1` enforces distinct role addresses.

Circuit artifacts are fetched from this deployment's own public
`/circuit/*` files on first prove, sha256-verified against the pins in
`packages/solver/src/cctp.ts`, and cached in `/tmp`.

## Environment (values set in Vercel, never in repo)

Core (all required for serverless quotes):

- `SOLVER_HMAC_SECRET` — quote HMAC signing (or `BATIN_SOLVER_HMAC_SECRET`)
- `BATIN_SOLVER_SEED_HEX` — 32-byte solver Batin seed, hex (or `SOLVER_SEED_HEX`)
- `BATIN_SOLVER_PAYOUT_KEY` — payout role key, hex (or `SOLVER_PAYOUT_PRIVATE_KEY`, or legacy `SOLVER_EVM_PRIVATE_KEY`)
- State store token — `BATIN_SOLVER_STATE_BLOB_TOKEN`, else
  `BATIN_BACKUP_BLOB_TOKEN`, else `BLOB_READ_WRITE_TOKEN`
  (Supabase backend will replace this behind the same API)

Per-mode / optional:

- `BATIN_SOLVER_CCTP_KEY`, `BATIN_SOLVER_INVENTORY_KEY`,
  `BATIN_SOLVER_ASP_KEY`, `BATIN_SOLVER_RELAY_KEY` (relay slice)
- `PRIVATE_BASE=1`, `PRIVATE_STELLAR=1`, `PRIVATE_ELYSIUM=1`,
  `PRIVATE_BNB=1`, `PRIVATE_CELO=1`
- `STELLAR_RELAYER_SECRET`, `STELLAR_ASP_SECRET` (separate accounts)
- `INVENTORY_84532` etc. — USDC base units; **seeds the ledger once**,
  later changes do not top up (same rule as the file ledger)
- `CRON_SECRET` — for the daily cron tick
- Fee/limit overrides with safe testnet defaults already in
  `packages/solver/src/config.ts`: `FEE_BPS=50`, `FEE_MIN_USDC=100000`,
  `MIN_CLAIM_USDC=1000000`, `MAX_CLAIM_USDC=500000000`,
  `QUOTE_TTL_SECONDS=600`, `CCTP_FEE_CAP_USDC=500000`,
  `STELLAR_SERVICE_FEE_USDC=0`, `STELLAR_MIN_CLAIM_USDC=100000`,
  `STELLAR_MAX_CLAIM_USDC=100000000`
- RPC/endpoint overrides (public testnet defaults built in):
  `SEI_RPC_URL`, `RPC_<chainId>`, `ELYSIUM_RPC_URL`, `BNB_RPC_URL`,
  `CELO_RPC_URL`, `STELLAR_RPC_URL`, `STELLAR_HORIZON_URL`,
  `IRIS_URL`, `CCTP_WRAPPER_ADDRESS`, `STELLAR_POOL_ID`,
  `STELLAR_FORWARDER_ID`, `SPONSOR_URL`, `RELAYER_URL`,
  `BATIN_CIRCUIT_ORIGIN` (defaults to the deployment origin)

Demo/mock modes are forced off in serverless quotes
(`PAYOUT_MODE=evm`, `SEI_WATCHER=sdk` regardless of deployment env).

## Limits

- One ledger document: every transition is a CAS write. Fine at
  testnet quote volume; a busy deployment wants row-level storage
  (the Supabase backend) before volume grows.
- Quote creation can wait behind a settling tick (≤25s, then 503).
- Watcher pool sync is cold-start heavy (archive load + trial
  decryption); the scanner cache is per-instance, scans are bounded
  per tick, and unscanned quotes wait for the next tick.
- Parked `needsReconciliation` quotes need a human with the ledger +
  explorer; there is no admin UI in this slice. Health exposes the
  last tick summary per instance (`lastTick`).
