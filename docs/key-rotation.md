# Key + seed rotation runbook

Testnet only, unaudited. Written 2026-12-22 (audit Slice D, H2). This is
the operator procedure for rotating every hot key and seed without
stranding funds. Nothing here has been executed against live env by
writing it: rotation is an operator action with Godwin's approval, one
role at a time, verifying health after each step.

## What is fail-closed now

Production (`BATIN_ENV=production`, or `VERCEL_ENV=production`, or
`NODE_ENV=production` outside Vercel) refuses to run shared:

- Solver process: legacy `SOLVER_EVM_*` present = refuse to start;
  `SOLVER_REQUIRE_SPLIT_KEYS=0` = refuse; every role in use needs its
  own key, all addresses distinct, none equal to the cold rescue address.
- Serverless relay: legacy fills neither relay nor ASP; relay == ASP
  address disables the relays.
- Serverless shield: sweeper needs its own key distinct from relay/ASP;
  custody + prover seeds required, distinct from quote seed/each other.
- Serverless quotes: legacy satisfies no role; duplicate role addresses
  or seed reuse make quotes unconfigured (honest `coreMissing` reasons).
- Sei web roles: `BATIN_RELAYER_KEY` == `BATIN_ASP_KEY` disables both.
- Stellar: relayer == ASP never builds (already enforced).

Preview/local keep the migration fallback with warnings. **Consequence:
the current production deployment will disable relay/shield/quotes/Sei
roles on the first deploy of this branch until split keys + seeds are
set in production env.** That is the intended fail-closed behaviour, not
a bug to work around by re-adding the legacy key. Do the rotation below
in preview first, then set production env, then deploy.

Role addresses are published in health (`/api/solver/health` →
`keyRoles`, `stellarKeyRoles`, `seedSeparation`; `/api/status` →
`keySeparation.roles`). Verify against your records after every step.
Addresses and env names only; key/seed values never appear there.

## EVM role keys (payout / cctp / asp / relay / sweeper / inventory)

Env names: `BATIN_SOLVER_<ROLE>_KEY` (Vercel) or
`SOLVER_<ROLE>_KEY_FILE` (0600 file, solver process). Rescue is
`SOLVER_RESCUE_ADDRESS` only (public); rescue key material in hot env
refuses startup.

Rotate one role at a time:

1. Generate the new key offline. Record only its public address.
2. Fund the new address for its role only (float table in
   `docs/solver-key-separation.md`). Keep floats small.
3. Set the role env to the new key in preview; deploy preview; check
   health `keyRoles.roles.<role>` is the new address, `separated: true`,
   no `problems`.
4. Exercise the role on preview (relay a testnet transact, sweep a
   shield address, run a quote) before touching production.
5. Set production env; redeploy; re-check health. Watch one full cycle
   of that role's traffic.
6. Drain the old address's float to the new one (or cold storage).
   Leave only what immutable on-chain roles still need (below).
7. Repeat for the next role. Never rotate two money roles in one deploy.

Immutable-role exceptions (cannot rotate without redeploy/retirement):

- Legacy-pool ASP poster (Elysium/BNB/Celo depth-20 pools) is the old
  shared address. A split ASP key cannot approve on those pools. In
  production the ASP role therefore stays off for legacy pools until
  they retire or are redeployed; gen-3 pools have no ASP. Do not put
  the old shared key back as "ASP" to make approvals work — that
  re-creates H2. Accept the legacy-approval outage or retire the pools.
- Legacy ShieldVault operator and CCTP wrapper rescue owner are the old
  address. Old vault sweeps/rescue need the old key held offline and
  used deliberately, not loaded in the hot environment.
- Stellar pool roles are immutable and scoped out of mainnet beta.

End state: old shared key = cold rescue + legacy-only duties, offline;
every hot role on its own key; `SOLVER_EVM_PRIVATE_KEY` deleted from
every environment (production refuses it anyway).

## Seeds (quote / custody / prover)

Env names: `BATIN_SOLVER_SEED_HEX` (quote),
`BATIN_SOLVER_CUSTODY_SEED_HEX`, `BATIN_SOLVER_PROVER_SEED_HEX`,
`BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX` (sweep-only). Solver process:
`SOLVER_*_SEED_FILE` equivalents.

- **Custody seed** derives Sei/Stellar shield operator accounts.
  Rotating it rotates every user's Sei/Stellar shield address. Safe
  rotation: set `..._CUSTODY_SEED_LEGACY_HEX` = old custody seed and
  `..._CUSTODY_SEED_HEX` = new seed in the same deploy. New
  registrations derive from the new seed; sweeps sign with whichever
  seed matches the stored vault address, so old addresses keep
  sweeping. Keep the legacy seed configured until old addresses have
  drained and users have re-registered (check registry + balances),
  then remove it. Removing it early strands funds sent to old
  addresses.
- **Quote seed** derives one-time invoice receiving keys + private-
  Stellar blindings. Rotating it mid-flight strands in-flight quotes
  (their receiving keys change). Rotate only with no quoted/claim-seen
  quotes outstanding, or accept those quotes expiring unpaid. There is
  no dual-quote-seed mode; do not rotate casually.
- **Prover seed** is the shield proving wallet. Rotating it is safe
  once its own notes are spent/exited; it holds no user custody.
- Seeds must be pairwise distinct in production; reuse disables shield
  (and quotes, for quote-seed reuse). Generate each from independent
  randomness, store separately, never derive one from another. One
  migration exception: pre-split custody derived from the quote seed, so
  legacy custody (sweep-only) may equal the unchanged quote seed; it
  must still differ from the fresh custody/prover seeds.

## Sei + Stellar role keys

- Sei: `BATIN_RELAYER_KEY` (sponsor) vs `BATIN_ASP_KEY` (poster, must
  match the pool's on-chain `aspPoster`). Rotating the ASP key requires
  a pool whose poster is the new address; the current testnet pool's
  poster is fixed. Rotate the relayer freely (fund gas first).
- Stellar: `BATIN_STELLAR_RELAYER_SECRET` vs `BATIN_STELLAR_ASP_SECRET`,
  distinct accounts enforced. ASP rotation likewise needs a pool whose
  poster matches.

## After any rotation

1. Health: `keyRoles.separated: true`, `problems: []`, role addresses
   match records; `seedSeparation.separated: true`.
2. One real testnet flow per rotated role.
3. Update deployment records with new public addresses (never secrets).
4. Old key/seed material: destroy hot copies; keep only documented
   cold/legacy copies offline.
