-- Batin Stellar pool event archive (testnet). Durable copy of the pool's
-- contract events, which Soroban RPC keeps for only ~7 days.
-- Code: packages/sdk/src/stellar-archive/supabase.ts. Docs: docs/stellar-event-archive.md.
-- Public chain data, but the tables are locked down: RLS on with no policies,
-- so only the service role (server and CI) can read or write.

create table if not exists public.stellar_archive_events (
  pool   text    not null,
  id     text    not null,          -- RPC event id (TOID-based), the dedupe key
  ledger integer not null,
  raw    jsonb   not null,          -- the event verbatim from getEvents
  inserted_at timestamptz not null default now(),
  primary key (pool, id)
);
create index if not exists stellar_archive_events_pool_ledger
  on public.stellar_archive_events (pool, ledger, id);

create table if not exists public.stellar_archive_meta (
  pool          text        primary key,
  network       text        not null,
  deploy_ledger integer     not null,
  to_ledger     integer     not null,  -- archive is complete through this ledger
  updated_at    timestamptz not null,
  integrity     jsonb       not null
);

alter table public.stellar_archive_events enable row level security;
alter table public.stellar_archive_meta   enable row level security;

-- Advance the cursor. Never moves backwards, so a slow or repeated writer
-- cannot rewind it.
create or replace function public.stellar_archive_advance(
  p_pool text, p_network text, p_deploy_ledger integer, p_to_ledger integer,
  p_updated_at timestamptz, p_integrity jsonb
) returns integer
language sql
set search_path = public
as $$
  insert into public.stellar_archive_meta as m
    (pool, network, deploy_ledger, to_ledger, updated_at, integrity)
  values (p_pool, p_network, p_deploy_ledger, p_to_ledger, p_updated_at, p_integrity)
  on conflict (pool) do update set
    to_ledger  = greatest(m.to_ledger, excluded.to_ledger),
    updated_at = case when excluded.to_ledger >= m.to_ledger then excluded.updated_at else m.updated_at end,
    integrity  = case when excluded.to_ledger >= m.to_ledger then excluded.integrity  else m.integrity  end
  returning to_ledger;
$$;

revoke all on function public.stellar_archive_advance(text, text, integer, integer, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.stellar_archive_advance(text, text, integer, integer, timestamptz, jsonb)
  to service_role;
revoke all on public.stellar_archive_events, public.stellar_archive_meta from anon, authenticated;
