# View-key authority decision

Written 2026-12-22 (audit Slice D). Testnet only, unaudited.

## The problem

The viewing key decrypts notes, so it looks like a read-only key an
auditor/accountant could be given. It is not read-only: historically it
also signed BatinNames claim/move (name hijack) and EscrowShield escape
(fund redirection once escape opens), plus shield-registry auth
(register/rotate/expire shield addresses, read receipts). Exporting it
as "read-only" would hand over all of that.

## Decision

1. **Name authority is separated in contract + SDK.** `deriveKeys`
   derives a dedicated `authKey`/`authPub` (HKDF info="auth").
   `BatinNames` binds the auth point in the record; claim and move are
   signed by the auth key only. A view-key signature cannot claim or
   move a name (forge + SDK tests pin this). Move may rotate the auth
   point. No circuit change.
2. **The viewing key is never shareable/exportable.** There is
   deliberately no view-key export API in the SDK, and none may be
   added until escrow escape + shield-registry auth are also separated
   (below). UI copy must never call it read-only. Anyone holding the
   view key must be treated as holding escape + registry authority.
3. **Escrow escape stays view-key-signed for this generation.**
   Separating it needs an auth point in the escrow constructor, which
   the sweeper/registry cannot derive from the public batin1 address
   (ownerPub + viewPub only). Doing it properly means an address-format
   v2 carrying authPub, or a registration protocol binding authPub with
   an auth-key signature, plus factory/registry migration. That is a
   pre-mainnet decision, not a patch: until then escape is bounded
   (only opens when the pool cannot accept a shield from that escrow:
   sunset, cap full, headroom < min, or dust balance < min) and the
   view key stays secret.
4. **Shield-registry auth stays view-key-signed** for the same reason
   (server verifies against the viewPub in the address). Same v2
   migration would move it to the auth key.

## Before any view-key export feature

- Address v2 with authPub (or equivalent binding) shipped and migrated.
- EscrowShield escape + shield-registry auth verified against authPub.
- Names already separated (done above).
- Export UX states exactly what the key can still do (decrypt all
  notes, past and future, for that account).

Until all four hold: no export, no sharing, no "auditor mode" built on
the raw view key. A disclosure proof (existing SDK disclosure surface)
is the shareable artifact instead.
