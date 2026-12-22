# Solver money audit fixes — Slice A (2026-12-22)

Base: main `7077586`. Branch: `fix/solver-money-audit-2026-12-22`.
Testnet only, unaudited. Circuit unchanged. Not merged/deployed.

## H1 — lease expiry double-burn/double-pay (private-Base)
- Fenced leases (`solver-state.ts`): monotonic fence on takeover,
  renewal while held, `assertLease` checked on **every** durable
  persist in quotes service (intent/`paying`/hash writes gate the next
  money step) and shield sweep (`shouldStop` + renewal).
- Private-Base intent persisted before unshield/burn/self-relay sends
  with deterministic sender nonce + intent block; burn also persists
  `burnIdempotencyKey = sha256(quoteId|payout|destination|commitments)`.
- Intent-without-hash parks in `recover()`; executor reconciles by
  scanning chain for (sender, nonce), adopts the landed hash, checks
  Iris for burns, re-sends only when the nonce is provably unused
  (reusing the same nonce, so at most one tx can land), else parks.

## H3 — unauthenticated quote griefing
- `validateQuoteInput` runs before the writer lease (also enforces
  batin1 checksum for private-Base).
- Caps: active quotes per client (3) / global (100), reserved USDC per
  client (100, beta per-user cap), hashed client key only.
- Durable creation budget in the ledger (120/h global, 12/h client),
  persisted before adapter work; cold starts cannot reset it.
- Default quote TTL 600s → 180s (shorter reservation hold).
- Terminal quotes pruned by retention (7d) and count (500); watcher
  seen-sets capped.

## H4 — unreserved Celo / stranded claimants
- Durable signed reservations for public + private-elysium/bnb/celo
  (mintable MockUSDC = accounting; Celo/public = scarce).
- On-chain inventory reconciliation before quoting and each tick:
  `available = max(0, onChain − reserved)`, deficit recorded and
  blocks new quotes; balance-read failure refuses the quote (503).
- FIFO honourability check at payout; unpayable claim-seen quotes
  auto-refund the Sei note (`refund.ts`: private transfer back for
  private modes, unshield to destination on Sei for public), intent
  persisted first, ambiguous refund parks.

## H5 — shield registry fill / sweep starvation
- Registration budgets (60/h global, 10/day/receiver) in durable meta.
- Fair sweep cursor rotates entry order per cycle; empty-entry
  backoff 15s doubling to 5min; signed `delete` action with
  merge-aware deletion; sweep intent persisted (and flushed
  serverless) before the sweep tx, recent intent parks that target;
  receipts capped per receiver (100) instead of one global 500.

## Mediums
- Durable sponsor budgets in signed CAS state: Sei gas sponsor
  (global/addr/client + wei ceiling), Sei relay sponsored sends,
  per-chain relay sponsored sends + gas drips (per-address/day).
- Signed state docs (HMAC) when `BATIN_SOLVER_STATE_HMAC_SECRET` /
  `SOLVER_HMAC_SECRET` is set; `BATIN_SOLVER_STATE_REQUIRE_SIGNED=1`
  after migration rejects unsigned legacy docs. Payout re-verifies
  the exact Sei note on-chain before paying.
- File state fail-closed in production; preview state disabled until
  `BATIN_SOLVER_STATE_PREVIEW_OK=1` confirms a separate project.

## Residuals / operator notes
- Set `BATIN_SOLVER_STATE_REQUIRE_SIGNED=1` after first signed write
  lands; until then unsigned legacy docs are accepted once.
- Preview deployments need a separate Supabase/Blob state project +
  `BATIN_SOLVER_STATE_PREVIEW_OK=1`, or solver state stays off there.
- Standalone solver relays keep per-instance sponsor counters
  (single process); serverless relays use durable budgets.
- Refund for public mode returns funds on Sei, not the destination
  chain; quote `lastError` says so.
- Web typecheck in a fresh worktree lacks generated circuit manifests
  (prebuild artifacts); solver typecheck clean.
