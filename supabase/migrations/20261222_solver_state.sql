-- Batin serverless solver state on Supabase free Postgres.
-- Run once in the Supabase SQL editor (or supabase db push) after creating
-- the free project. Then set in Vercel (production + preview):
--   BATIN_SUPABASE_URL=https://<project-ref>.supabase.co
--   BATIN_SUPABASE_SERVICE_ROLE_KEY=<service role key, server only>
-- The app switches from Blob fallback to Supabase automatically when both
-- are present (apps/web/lib/server/solver-state.ts). Testnet only.
--
-- Security: RLS enabled, NO anon/authenticated policies. Quote terms,
-- shield registry and receipts are reachable only with the service-role
-- key from server functions. Never expose that key to the browser.

create table if not exists public.solver_state (
  name       text primary key,
  data       jsonb not null,
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.solver_state enable row level security;
-- No policies on purpose: service role bypasses RLS, everyone else denied.

-- Durable job queue for tick work (quote payouts, shield sweeps, Stellar
-- approvals). Claiming is atomic: update ... where status='pending'
-- returning, or select ... for update skip locked in an RPC later.
create table if not exists public.solver_jobs (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null,               -- quote-payout | shield-sweep | stellar-approve
  dedupe_key  text not null unique,        -- idempotency: one job per money step
  payload     jsonb not null default '{}'::jsonb,
  status      text not null default 'pending'
              check (status in ('pending','running','done','failed','parked')),
  attempts    int not null default 0,
  run_after   timestamptz not null default now(),
  locked_until timestamptz,
  last_error  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists solver_jobs_due_idx
  on public.solver_jobs (status, run_after);
alter table public.solver_jobs enable row level security;
-- No policies on purpose (service role only), same as solver_state.

-- Optional frequent tick without Vercel Pro cron: pg_cron + pg_net call the
-- app tick endpoint every minute. Enable extensions in Supabase dashboard
-- (Database > Extensions), store the CRON_SECRET in Vault, then schedule:
--
--   create extension if not exists pg_cron;
--   create extension if not exists pg_net;
--   select cron.schedule('batin-solver-tick', '* * * * *', $$
--     select net.http_get(
--       url := 'https://batin.online/api/solver-tick',
--       headers := jsonb_build_object(
--         'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'batin_cron_secret'))
--     );
--   $$);
--
-- Until then the app uses opportunistic ticks on API requests plus the
-- daily Vercel cron backstop. Free-tier note: Supabase free projects pause
-- after inactivity; the daily tick keeps it warm, and Blob fallback covers
-- a paused/unreachable Supabase only if env is removed — monitor health.
