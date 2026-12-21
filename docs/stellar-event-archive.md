# Stellar event archive

Testnet only. Production (batin.online) is untouched by this branch; nothing
here deploys itself.

## Why

Soroban RPC retains contract events for only ~7 days (~120,960 ledgers). The
Stellar pool `CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5` was
deployed at ledger 6265134 (2026-12-15), so wallet sync from the deploy
ledger starts failing with a retention error around 2026-12-22 unless the
events are archived first. This is the Stellar counterpart of the EVM event
archive (`apps/web/lib/server/archive.ts`), with one difference: the EVM
archive stores decoded logs, this one stores the raw RPC events verbatim
(base64 XDR topics/value), so the stored format does not depend on any
decoder's shape and the Stellar SDK's `decodePoolEvent` consumes archived
events unchanged.

## Pieces

- `packages/sdk/src/stellar-archive/index.ts` — the self-contained core (no
  `@stellar/stellar-sdk` dependency; `getEvents` is plain JSON-RPC and the
  integrity check parses the few topic shapes it needs itself). Kept in its
  own directory so it does not collide with the in-flight Stellar SDK port;
  that port can re-export or absorb it.
  - `extendStellarArchive(store, cfg)` — the archiver. First run fetches
    deploy ledger → tip; later runs resume from `toLedger - 20` (overlap
    against a lagging RPC node) and dedupe by event id. Append-only: merging
    never removes an event, the same id with different bytes is a hard
    error, `toLedger` never moves backwards. If retention has already
    passed the archive's end, it throws a named gap error instead of
    papering over missing history.
  - `syncStellarPoolEvents(cfg)` — wallet-side: archived history + RPC tail,
    merged and integrity-checked. This is what keeps sync working after the
    deploy ledger ages out. Falls back to RPC-only while retention still
    covers the deploy ledger; throws rather than returning a partial
    history when neither source covers the start.
  - Integrity, checked on every parse/extend/sync (never trusted from the
    stored block): leaves from `new_commitment` events contiguous from 0,
    Poseidon root (depth 20) equal to the latest `root_added` root whose
    `next_index` equals the leaf count.
- `packages/sdk/scripts/stellar-archive.ts` — manual/dev archiver run against
  a local file store (atomic tmp+rename). `--check` re-fetches the full
  history from RPC and compares counts/root (only possible while retention
  still covers the deploy ledger).
- `apps/web/lib/server/stellar-archive{,-core}.ts` — the web app's store:
  a **private** Vercel Blob store when `BATIN_STELLAR_ARCHIVE_BLOB_TOKEN` is
  set (its own store/token, like passkey backup — do not reuse the public
  EVM archive store, which cannot hold private blobs, or the passkey store),
  a local file in dev / with `BATIN_STELLAR_ARCHIVE_STORE=file`, and
  explicitly unconfigured in production otherwise.
- `apps/web/app/api/stellar-events/v1/route.ts` — serving. `GET` full
  archive, `GET ?from=&to=` ledger range, `GET ?meta=1` coverage. Flag-gated:
  404 unless `NEXT_PUBLIC_STELLAR_ENABLED=1` (or server-only
  `BATIN_STELLAR_ENABLED=1` to test the API before the UI ships).
- `apps/web/app/api/stellar-events/v1/extend/route.ts` — the archiver tick,
  `CRON_SECRET`-protected like the ASP sweep. Deliberately **not** gated by
  the Stellar UI flag: history must keep accumulating while the UI is off.

## Env vars

| Var | Where | Meaning |
|---|---|---|
| `NEXT_PUBLIC_STELLAR_ENABLED=1` | web | Turns on Stellar UI + archive serving |
| `BATIN_STELLAR_ENABLED=1` | web server | Serving override without the UI flag |
| `BATIN_STELLAR_ARCHIVE_SUPABASE_URL` | web server, GitHub secret | Supabase project URL for the archive tables (preferred store) |
| `BATIN_STELLAR_ARCHIVE_SUPABASE_KEY` | web server, GitHub secret | That project's service role key. Server/CI only |
| `BATIN_STELLAR_ARCHIVE_BLOB_TOKEN` | web server | Private Blob store token for the archive |
| `BATIN_STELLAR_ARCHIVE_STORE=file` | web server | Force the local file store |
| `BATIN_STELLAR_ARCHIVE_DIR` / `BATIN_STELLAR_ARCHIVE_FILE` | web/script | File store location |
| `BATIN_STELLAR_RPC_URL` | web/script | Override the testnet RPC endpoint |
| `CRON_SECRET` | web server | Existing secret; gates the extend route |

No secret is ever returned by the API; the events are public chain data.

## Scheduling and durability

The daily Vercel cron (`23 6 * * *` in `apps/web/vercel.json`) calls the
extend route. It only persists with a durable store.

What went wrong (found 2026-12-21): production ran with
`BATIN_STELLAR_ARCHIVE_STORE=file` and no Blob token. The deployment
filesystem is read-only, so every extend write fell back to a tmpdir copy in
one function instance. The serving route never saw it and it vanished on the
next cold start, so `?meta=1` kept showing the Dec 16 seed (to ledger
6281462) while the cron returned 200. The file store now refuses that
fallback on the production deployment (`VERCEL_ENV=production`), so the same
mistake is a loud 500.

Three layers keep history alive:

1. **Supabase (the live store):** two tables and one function,
   `apps/web/supabase/stellar-archive.sql`. Each extend inserts only events
   it has not stored, then advances a forward-only saved ledger, so a run
   that dies halfway or a missed day just catches up on the next run.
   RLS is on with no policies: only the service role key reads or writes.
   The web app uses it when `BATIN_STELLAR_ARCHIVE_SUPABASE_URL` and `_KEY`
   are set (it wins over Blob and file). An empty or older table starts from
   the bundled seed. If the project is unreachable, serving falls back to
   the seed and the next write fails loudly.
2. **Hourly runs with an alarm:** `.github/workflows/stellar-archive.yml`
   runs at :41 every hour. It refreshes the git copy, extends Supabase when
   the two repository secrets are set, and every 6 hours checks what
   batin.online serves (`scripts/stellar-archive-health.ts`). More than a day
   behind fails the run, and GitHub emails the owner. Hourly writes also keep
   a free Supabase project from pausing after a week idle. The Vercel cron
   stays daily because Hobby crons run at most once a day.
3. **Git copy (backstop, no infra):** the seed
   `apps/web/.data/stellar-events/<pool>.json`, committed when events were
   added or it is ~2 days behind. Pushes use `GITHUB_TOKEN`, so they never
   start the deploy job.

Private Vercel Blob (`BATIN_STELLAR_ARCHIVE_BLOB_TOKEN`) still works as an
alternative store, with the same seed fallback.

Setup for Supabase: run the SQL once in the project, set the two env vars in
Vercel production and as GitHub repository secrets, then deploy. The first
extend copies the seed into the tables.

Alert on a non-200 from extend. A gap error means retention passed the
archive end and only another archive copy can heal it.

## Limits

- Single JSON document per pool, rewritten whole on extend (like the EVM
  archive). Fine at testnet scale (33 KB for the full history today);
  segmenting by ledger range is the scaling step if the pool gets busy.
- Single scheduled writer assumed. Extend re-reads and re-merges before
  writing, so a racing second writer's events are kept, but there is no
  lock/CAS in Blob.
- Integrity proves the leaves hash to a root the pool emitted; it does not
  prove every nullifier/deposit event is present (a missing nullifier would
  overstate a balance). The root check plus append-only-from-RPC fetching is
  the current bar, same trust shape as the EVM archive.
- Testnet only: the core refuses any other network label, and there is no
  mainnet pool config to point it at.
