# Passkey cloud backup (v1)

Why: the wallet seed lived only in one browser, sealed by the passkey. Flushing the phone lost
it, and restore was backup-file-only. Passkey backup makes recovery feel like a normal app login
while staying self-custody: the server stores a blob it cannot read. The backup file stays as
the second way back in.

## How it works

- Seal: the same wrap the on-device vault already uses. `prfWrap` =
  HKDF-SHA256(passkey PRF output, info=`seed-wrap`) → AES-256-GCM, additional data
  `spp-seed-v1 || credentialId`. PRF eval input is the existing fixed `PRF_SALT`.
- Store key: `lookupId = b64url(SHA-256("batin/passkey-backup/v1/lookup" || credentialId))`.
  The server never sees the seed, the PRF output, the decryption key, or the credential id.
- Write auth: `writeToken = b64url(HKDF-SHA256(prfOutput, info="batin/passkey-backup/v1/write-auth"))`.
  First write binds `sha256(writeToken)` (trust on first use — knowing the lookup id requires
  knowing the credential id, which only the passkey holder has). Later writes and deletes must
  present the token, which only someone who can produce the PRF output can derive. Nobody can
  overwrite or delete another wallet's backup without its passkey.
- API: `GET|PUT|DELETE /api/passkey-backup/v1`. Body cap 2 KB, strict blob shape validation
  (iv 12 bytes, ciphertext exactly 48 bytes = 32-byte seed + GCM tag, no extra fields),
  per-IP rate limits (60 reads/hr, 20 writes/hr, per instance).
- Enable: on by default for new passkey wallets (best-effort upload at creation; failure never
  blocks wallet creation). Existing wallets: Settings → Backup → "Turn on passkey backup"
  (one passkey tap). Status shows "Passkey backup is on (saved …)".
- Restore: fresh device → "Restore a wallet" → "Restore with passkey". A discoverable-credential
  WebAuthn get with PRF eval returns the synced credential id + PRF output; the client derives
  the lookup id, fetches the blob, unseals locally, and adopts it as the device vault.
  File restore is untouched and shown right below it.
- No PRF (older browser/authenticator): clear message, fall back to the backup file.

## Threat / abuse model, honestly

- Server compromise or curious operator: gets sealed blobs keyed by hashed credential ids.
  Without a passkey's PRF output the seed is AES-256-GCM ciphertext. No seed, no key, no
  credential id, no address linkage in the record.
- What the server does learn: that *some* passkey backup exists, its size (~200 bytes), and
  upload/fetch timing + IP. That is metadata, stated plainly.
- Availability is trusted, confidentiality is not: if the store deletes or withholds a blob,
  passkey restore fails and the backup file is the fallback. This is why both are kept.
- Squatting: an attacker who somehow learns a lookup id before first write could bind their own
  token and block the real upload (denial of backup, not theft — they cannot produce a blob the
  real passkey would open, and restore would fail loudly, falling back to the file). Learning a
  lookup id requires the credential id.
- Passkey sync is the platform's job (iCloud Keychain / Google Password Manager). If every
  device with the passkey is lost and sync is gone, only the backup file (or a future recovery
  phrase) saves the wallet. The UI says this.
- RP ID binding: passkeys are bound to the site's hostname. A backup made on batin.online only
  restores on batin.online, not on a temporary tunnel hostname, and vice versa.

## Storage: what production needs (decision for Godwin)

Implemented behind one `BackupStore` interface (`apps/web/lib/server/backup-store.ts`):

1. **Vercel Blob, private access** (adapter done): set `BATIN_BACKUP_BLOB_TOKEN` to a token for
   a *private* Blob store. Note the existing archive store is public; private blobs need their
   own private store. Simplest production path.
2. **File store** (done, dev/temp-link): `BATIN_BACKUP_STORE=file`, JSON under
   `apps/web/.data/passkey-backups/` (gitignored). In production without a blob token the API
   returns 503 rather than silently writing to an ephemeral filesystem.
3. Future decentralization options, same interface: IPFS pinning (blob is self-authenticating
   ciphertext; lookup id as the key, pinning service or user-pinned), or serving blobs from the
   relayer. The blob format does not change.

## Not yet done

- Cross-device passkey sync is untested here (needs real phone + laptop on one hostname).
- Recovery phrase and social recovery are later options; file + passkey cover v1.
- Delete-from-Settings UI (API + client helper exist; no button yet).

## PRF output length and rollback (Dave report track J)

- A PRF result shorter than 32 bytes is refused everywhere it would seal or
  open a seed (`assertPrfOutput` in the SDK): HKDF would stretch it, but the
  seed would only have that much entropy behind it.
- `prfUnwrap` also checks the sealed shape exactly (12-byte IV, 48-byte
  ciphertext = 32-byte seed + GCM tag), mirroring `passUnwrap`.
- Rollback: the web client remembers the newest backup `createdAt` it has
  uploaded or downloaded per credential and refuses an older blob from the
  server. A fresh device has no such memory, so a malicious/stale server
  could still serve it an old seed; closing that needs a monotonic counter
  the client can verify independently (e.g. anchored on-chain), not done.
  Blobs with a far-future `createdAt` are rejected so they cannot win every
  rollback comparison.
