# Event archive trust (Dave report #7)

Testnet only, unaudited. What an event archive does and does not prove,
after the SDK fixes for Dave's findings 1, 7, 8, 12
(branch `fix/dave-scan-archive-address`).

## Authenticated

- **EVM leaves.** `PoolEventCache.loadArchive` keeps an archive only if its
  commitments, at their leaf indices, hash to a root the pool knows
  (`isKnownRoot`). Commitments + leaf order are authenticated.
- **Stellar leaves.** `parseStellarArchive` / `extendStellarArchive` /
  `syncStellarPoolEvents` now refuse an archive whose leaves are not
  covered by a `root_added` with `next_index` exactly equal to the leaf
  count (`rootMatches === true` whenever there are leaves). Previously
  `rootMatches === null` (no root, or leaves appended past the last root)
  was accepted. An empty pool (0 leaves) is the only null case left.
  Archive *slices* are therefore not parseable as complete archives.
- **Conflicts are loud, never first/last-write-wins.** Same deposit id /
  approval id / leaf index / archive log key / Stellar event id with
  different content throws — in EVM `fromArchive`, `fromJSON`, and cache
  `merge()` (archive vs RPC overlap re-read), in Stellar
  `mergeStellarEvents`, and in both scans for a conflicting leaf.
  Identical duplicates still dedupe. Recovery from a conflict throw is a
  full resync from RPC (drop the cache/archive copy).
- **Duplicate commitments** (#12): both EVM and Stellar scan keep every
  ciphertext candidate per commitment and try them all, so a garbage
  duplicate cannot hide the legitimate note. Duplicate leaves themselves
  remain separately spendable (nullifier binds leaf index); the residual
  is double fee / privacy link, as Dave downgraded it.

## NOT authenticated — residual trust in the archive operator

The root covers leaves only. These archive fields are unauthenticated:

- **Ciphertexts** (`encryptedOutput`): a poisoned entry hides that note
  from scan (balance under-report / apparent loss) until a resync from
  RPC. It cannot fake a note: scan accepts a plaintext only if its
  recomputed commitment equals the authenticated leaf.
- **Nullifiers**: a fake nullifier marks a note spent in scan (hiding);
  a missing one shows a spent note as unspent (the spend proof then
  fails on-chain). Neither moves funds.
- **Deposit metadata** (depositor/amount/asset/approved/refunded): can
  fake or hide a pending-deposit display. Refund/approval state that
  matters is enforced by the pool contract, not the archive.
- **Stellar `root_added` itself** comes from the archive, so a wholly
  forged archive can be self-consistent. Callers with a signer must check
  the computed root against the pool — Stellar wallet sync does
  (`current_root` / `is_known_root`); the archive module alone cannot.
- **Age**: EVM cache `update()` re-reads only a ~30-block overlap, and
  Stellar sync an overlap behind `toLedger`. A poisoned entry older than
  the overlap is never re-read, so it persists until a full RPC resync.
  Conflict detection only fires where a second copy is actually seen.

Fixing the residual properly needs per-event authentication the current
formats don't carry: e.g. archive entries bound to tx receipts / block
headers (EVM), ledger-close proofs (Stellar), or a signed archive with a
published operator key — plus a client policy of periodic full resync
where RPC retention allows. Until then: treat the archive as a
availability aid for leaf history, not as a trusted source for
ciphertext/nullifier/deposit state, and resync from RPC before acting on
a surprising balance.
