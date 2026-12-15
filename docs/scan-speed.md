# Scan & app speed (2026-12-15 night)

Live issue: a receiver claiming a 5 USDC link sat minutes on
"Find the payment in the pool"; link creation and sync also felt slow.
Speed is a selling point, so this was profiled, not guessed.

## Measured (build VM, Sei pool at 80 leaves / 14 deposits)

| Flow | Before | After |
| --- | --- | --- |
| BabyJub scalar mul | ~65 ms | ~2.4 ms |
| Full pool scan, cold | 6,978 ms (108 decrypts) | 676 ms (84 decrypts) |
| Repeat sync scan | 3,625 ms | 0.4 ms (memoised) |
| Claim "find" step | full trial-decrypt scan | leaves only, 0 decrypts |
| Fresh Base sync | ~330 eth_getLogs ranges (200-block cap) | 1 archive fetch + tail |
| First prove | ~18 MB circuit download inside the flow | warmed in background on wallet open |

Cheap Android multiplies CPU times several-fold, which is why 80 leaves
already felt like minutes.

## Root causes and fixes

1. **Affine BabyJub arithmetic inverted the field on every point add.**
   `mul`/`add` now use extended twisted-Edwards coordinates (Hisil et al.),
   cross-checked against @zk-kit in `packages/sdk/test/babyjub.test.ts`.
   This speeds every encrypt, decrypt, self-check and key derivation,
   including Stellar note encryption.
2. **Every sync re-decrypted the whole pool, deposits twice.**
   Decrypt results are memoised in memory per (chain, pool, owner, cm);
   repeat syncs only decrypt new leaves. The memo never leaves the device
   and holds no more than the notes a scan returns. Scan is chunked/async
   with leaf progress so the UI thread never freezes.
3. **Claiming scanned for notes it did not need.** A link's commitment is
   known from the link itself; finding its leaf needs only the leaf list.
   `sync(..., { scan: false })` on the claim and solver-claim paths.
4. **Base/Elysium had no event archive.** `/api/events/v1?pool=base|elysium`
   now serves verified archives (same root/nullifier/deposit checks as Sei),
   seeded/extended server-side; fresh phones fetch one archive plus a tail.
5. **Prover artifacts downloaded inside the first flow.** `warmProver()`
   now runs idle after wallet open (cached after the first time).
6. **Serial network checks.** Sponsor/relay-info checks run in parallel
   with sync on link/send/withdraw/combine. Log-range parallelism 4 → 8.

## Privacy note

No privacy change. Archives hold public chain data only and are verified
against on-chain roots before adoption, exactly as the Sei archive was.
The decrypt memo is device-local memory. The server still cannot learn
which note is whose; claiming still proves on-device.

## Mainnet design: view tags (not retrofitted)

Trial decryption is O(pool) on first scan. The mainnet ciphertext format
should carry a short view tag, e.g. `tag = H(sharedSecret)[0..2]` emitted
with each note: scanners compute the tag per note (one hash after the ECDH
they already do — or, with a tag key derived from the view key, a cheaper
check) and only AEAD-decrypt matches (~1/65536 false positives at 2 bytes).
Tags must be unlinkable across notes (fresh ephemeral per note, as today)
and must not reveal sender or amount. This is a ciphertext-format change,
so it lands with the mainnet pool/ceremony, not on live testnet notes.
Until then: fast arithmetic + memo + archive keep first scans ~seconds
and repeat syncs ~instant at testnet scale.
