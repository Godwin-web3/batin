# Serverless shield-address watcher (testnet only)

Shield-address registration, the sweep watcher and sweep receipts run
inside Vercel functions — no solver process, no tunnel. Same
`ShieldAddresses` class as the solver (`packages/solver/src/shieldAddress.ts`),
hydrated from durable state to a private `/tmp` directory for one
bounded operation and persisted back with compare-and-swap
(`apps/web/lib/server/serverless-shield.ts`,
`serverless-shield-core.ts`, state via `solver-state.ts`).

## Routes

- `POST /api/solver/shield-address` — register/rotate/expire (receiver
  view-key signature, unchanged). Serverless when configured, else the
  `SOLVER_URL` proxy as before.
- `POST /api/solver/shield-receipts` — receipts (receiver signature or
  `x-batin-receipts-secret`). Checkout status reads receipts locally
  when the serverless watcher is configured.
- `POST /api/solver/shield-tick` — public nudge (rate-limited per
  client + global throttle + lease). Body ignored.
- `GET /api/solver/shield-tick` — cron backstop, `CRON_SECRET` bearer.
  Parent adds to `apps/web/vercel.json` crons:
  `{ "path": "/api/solver/shield-tick", "schedule": "37 6 * * *" }`
  (Hobby cron is daily-only; it is a backstop, not the latency path.)

Latency without cron: an opportunistic bounded tick runs after relay,
health, shield and checkout-status requests (`after()`), plus the
nudge. Ticks are bounded (start-budget 30–35s, max 2–4 sweeps,
max 4 pending retries) and single-writer via a CAS lease; every sweep
re-checks the on-chain balance first, so a repeated/overlapped tick
cannot double-sweep. State writes persist incrementally during a tick
(`onStateChange`), so a killed function loses at most the in-flight
sweep's receipt — the funds are already in the pool and the drained
escrow reads below the minimum next tick.

## Env (names only)

- `BATIN_SOLVER_SWEEPER_KEY` (fallback `BATIN_SOLVER_RELAY_KEY`, then
  legacy `SOLVER_SWEEPER_PRIVATE_KEY` / `SOLVER_EVM_PRIVATE_KEY`)
- `BATIN_SOLVER_SEED_HEX` (fallback `SOLVER_SEED_HEX`)
- `STELLAR_ASP_SECRET` (optional; without it Stellar shield addresses
  report `unavailable: ["stellar"]`)
- `SOLVER_RECEIPTS_SECRET` (required in production, else the
  serverless watcher stays off and routes fall back to the proxy)
- `ESCROW_REGISTRY_JSON`, per-chain `*_RPC_URL` (optional)
- Durable state store env (Supabase/Blob): see `apps/web/lib/server/solver-state.ts`

Unconfigured = previous behaviour exactly (proxy or 404).

## Registry migration

State is one document (`shield-addresses` in solver-state):
`{ version: 1, entries, pending, receipts }`, the same three JSON
shapes the solver process kept as `shield-addresses.json`,
`shield-pending-approvals.json`, `shield-receipts.json`. To migrate an
existing solver registry, write that document once (entries/pending/
receipts arrays verbatim) before enabling the env above, and stop the
solver watcher first — two watchers with the same sweeper key race
nonces. A bare entries array is also accepted and normalised.
Concurrent writers merge three-way (registrations, slot changes,
pending, receipts union), so a registration during a tick is never
clobbered.

## Limits

- One tick sweeps at most 4 funded addresses; a backlog drains over
  successive ticks/nudges. Registry caps are unchanged (10k entries,
  64 slots/receiver); balance checks are parallel with a 12s cap.
- A sweep already in flight is never interrupted; prove + tx can push
  a tick past its start-budget toward the 60s function limit.
- Stellar sweep needs `STELLAR_ASP_SECRET`; Sei approval calls this
  deployment's own `/api/asp/v1/approve`; other chains approve via the
  serverless relays (no relay key = approval queues in pending).
- `shield-request` (direct shield proving) is not in this slice and
  still proxies to `SOLVER_URL` when set.
