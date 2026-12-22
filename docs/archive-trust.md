# Event archive trust (Dave report #7, audit H7)

Testnet only, unaudited. What an event archive does and does not prove.
Dave #7 fixes landed on `fix/dave-scan-archive-address`; the H7 completion
(web app + SDK + server archive, branch `fix/audit-archive`) is below.

## Rule: archives are hints, RPC is authoritative

No archive, local cache, or contributed copy is ever authority for pool
history. Concretely, in the web wallet (`lib/wallet/events.ts` +
`event-logs.ts`), the SDK (`cache.ts`, `stellar-archive/`), and the server
archive (`lib/server/archive.ts`):

- **Bounded before allocation.** Event/log count, `leafIndex` /
  `next_index`, ciphertext and body sizes, and field shapes are capped
  (`MAX_*` in SDK `constants.ts`, mirrored in web `event-logs.ts`; raise
  in lockstep). A poisoned entry with a huge leaf index is refused, not
  allocated — previously that was a sync DoS in web, SDK, Stellar, and
  the unauthenticated server contribution endpoint.
- **Conflicts drop the hint, never first-write-wins.** Same log key /
  leaf / deposit id / Stellar event id with different content refuses the
  archive/cache/contribution. Identical duplicates dedupe.
- **RPC wins the overlap window.** Sync re-reads an overlap behind the
  cached tip; cached/hint entries inside that window that RPC does not
  report (fake nullifier/deposit logs included — SDK nullifiers are no
  longer union-merged) or reports differently are dropped, the whole
  cache/hint is discarded, and sync resyncs from RPC (web: at most two
  conflict resyncs, then a plain failure; SDK cache: drop + full RPC
  resync; Stellar: drop archive + RPC resync). If RPC retention no
  longer covers the history, sync fails closed rather than serving the
  conflicted copy. A cache claiming coverage far beyond the chain head
  is likewise dropped.
- **No persistence or spread of poison.** A conflicted web cache is
  deleted from localStorage, not saved; hint-sourced web caches are
  never contributed back to the server archive; a server contribution
  conflicting with the stored archive is rejected; server RPC extend
  removes stored logs in its overlap that RPC does not report; a stored
  server blob failing validation is not served.
- **Stellar root fail-closed.** `rootMatches === true` is required
  whenever there are leaves (empty pool is the only null case; archive
  slices are not parseable as complete archives). That is only
  self-consistency — `root_added` comes from the archive — so
  `BatinStellarWallet.sync()` refuses to sync from an archive without a
  signer/view source to check the computed root against the pool
  (`current_root`/`is_known_root`). `verifyViews: false` is an explicit
  test/script opt-out; balances from it must not be acted on. The web
  adapter no longer falls back to an unverified balance when the sponsor
  (its view source) is unreachable.
- **Scan memo clear.** `clearScanMemo()` (SDK) drops memoised plaintexts
  including link secrets; the web app calls it on lock, and forget-device
  also removes the `batin.v2.*` event caches. `PoolEventCache.clear()`
  resets a cache for resync.

## Authenticated / verified on adoption

- **EVM leaves.** Web `adoptArchive` and SDK `PoolEventCache.loadArchive`
  keep a hint only if its commitments, at their leaf indices, hash to a
  root the pool knows (`isKnownRoot`). Commitments + leaf order are
  authenticated.
- **Nullifiers and deposits.** Adoption additionally verifies every
  archived nullifier is spent on-chain (`nullifierSpent`) and every
  non-instant deposit/approval/refund matches the pool's deposit record
  (commitments hash, depositor, asset, amount, state). Any mismatch
  drops the whole hint; RPC sync decides from there. The server archive
  contribution check does the same.
- **Duplicate commitments** (#12): both EVM and Stellar scan keep every
  ciphertext candidate per commitment and try them all, so a garbage
  duplicate cannot hide the legitimate note. Duplicate leaves themselves
  remain separately spendable (nullifier binds leaf index); the residual
  is double fee / privacy link, as Dave downgraded it.

## NOT authenticated — residual trust in the archive operator

- **Ciphertexts** (`encryptedOutput`): the root does not cover them and
  they cannot be verified without a view key or receipt proofs. A
  poisoned ciphertext for a leaf older than the RPC overlap hides that
  note from scan (balance under-report / apparent loss) until a full RPC
  resync replaces it. It cannot fake a note: scan accepts a plaintext
  only if its recomputed commitment equals the authenticated leaf, and
  it cannot move funds. The same applies to brand-new leaves in a server
  contribution: the server cannot verify their ciphertexts, only that
  they do not conflict with stored history.
- **Age**: overlap re-reads are ~30–40 blocks (EVM) / ~20 ledgers
  (Stellar). Poison older than the overlap is undetectable by overlap
  comparison alone; the on-chain nullifier/deposit checks above narrow
  it to ciphertexts (and Stellar ciphertext/nullifier/deposit events,
  which have no equivalent cheap on-chain check — the Stellar root check
  covers leaves only).
- **Missing entries** in a hint (omitted nullifier/deposit) show a spent
  note as unspent or hide a pending deposit; spends still fail on-chain
  if the nullifier is spent. Neither moves funds.

Fixing the ciphertext residual properly needs per-event authentication
the current formats don't carry: archive entries bound to tx receipts /
block headers (EVM), ledger-close proofs (Stellar), or a signed archive
with a published operator key — plus periodic full resync where RPC
retention allows. Until then: treat the archive as an availability aid
for leaf history, and resync from RPC before acting on a surprising
balance.
