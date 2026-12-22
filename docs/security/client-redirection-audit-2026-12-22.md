# Client redirection audit fixes (Slice B) — 2026-12-22

Branch `fix/audit-client` on main `7077586`. Testnet only, unaudited.
Covers HIGH 6, 8, 9 and the client mediums from the 2026-12-22 own-audit.
No circuit or contract changes.

## HIGH 6 — merchant payment no longer executes solver calldata

External-wallet merchant pay (`RequestShell.tsx`) used to fetch ready-made
shield calldata from `/api/solver/shield-request` and submit it after
checking only metadata (pool/token/amount). No calldata check can tell
whose note a commitment belongs to, so a malicious solver could shield the
payer's USDC to an attacker.

Now the shield is built and proven on the payer's device: ephemeral keys,
`planShieldTo` for the receiver in the request link, `buildTx` with a
`rootOverride` read from the pool's `currentRoot()` (dummy-input shields
only; the pool rejects an unknown root on-chain, so a lying RPC can only
revert, never redirect), worker prover, calldata encoded locally, and a
pre-approval assertion on kind/amount/fee/recipient/relayer. The solver is
not involved. Trade-off: the payer's device downloads proving artifacts
(~18 MB, cached) — the manual-send address remains as the no-prove path.
The server `shield-request` endpoint still exists for other callers; this
client no longer uses it.

## HIGH 8 — tag links cannot silently overwrite `@name`

`rememberTag` throws `TagConflict` when a known name maps to a different
address; only explicit confirmation overwrites. `TagEntry` shows old/new
fingerprints and keeps the old mapping until the user replaces it. The
same guard covers pasting a tag into Send (`resolvePayee`).

## HIGH 9 — signed `$handle`/phone directory, fingerprints, pinning

Directory records are signed by the view key inside the batin1 address
(`packages/sdk/src/directory.ts`: `signHandleRecord`/`signPhoneRecord`,
domain-separated `signAuth`). Claims/registrations without a valid
signature are refused; moving a handle needs the current owner's move
signature; the bearer claim secret is deleted (nothing plaintext in
localStorage; legacy `batin.handle.secret.*` purged on boot/lock/forget).
Payers verify the signature on-device (server `verified` flag never
trusted), see the address fingerprint in every confirmation (HandlePay,
PhoneClaim, Home pay, payroll review, Send review, merchant summary,
disclosure viewer, payslip signer), and the first address seen for a name
is pinned (`lib/wallet/redirection.ts`); a change is a loud warning, and
payroll fails closed on a changed pin or an unconfirmed unsigned record.
Legacy unsigned records resolve flagged `verified:false`; the owner
upgrades by re-claiming with a signature. First-claim squatting of an
unclaimed name remains possible — that is naming policy, mitigated by
fingerprints + pinning, not solved here.

## Client mediums

- **Shield addresses**: EVM addresses are derived locally; a differing
  solver-returned address is ignored with a warning (including `act()` and
  the localStorage cache). Stellar (operator account, underivable) is
  pinned first-seen; a change keeps showing the old address until the user
  accepts, and the trust limit is labelled. Merchant-request Stellar
  deposit addresses are pinned per receiver with a change warning.
- **Quotes**: `assertQuoteBinding` binds every polled update to the
  accepted quote (id/mode/chain/asset/amounts/destination/solver address/
  expiry, forward-only status); "paid" without payout evidence (tx hash or
  approved stage) is refused. Explorer links come from a per-chain
  allowlist, never the solver's `explorerUrl`. Merchant "paid" was already
  on-chain note matching, not solver status.
- **`@name` review**: resolution happens before review; review shows
  address, fingerprint and source; pay re-resolves and refuses on drift.
  RPC failure falling back to a saved tag is labelled, never silent.
- **Checkout**: no auto-create from URL params (checkout, guest request,
  POS all need the explicit create tap after seeing prefilled terms);
  invalid amounts are refused at parse; return/cancel links are labelled
  with the exact origin they leave Batin for.
- **QR/pay URLs**: known Batin routes open in-app; anything else —
  including a Batin-looking path on a foreign origin — needs an explicit
  external-origin confirmation (QrCash scan/paste, Home pay input).
- **Disclosure/payslip**: fragments stripped after read; disclosure shows
  the address fingerprint; payslip shows the signer fingerprint, labels
  the employer name self-asserted, and pins the signer per employer name
  with a change warning.
- **Forget/lock**: `lib/wallet/device-keys.ts` registry. Lock kills the
  prover worker, clears the SDK scan memo (`clearScanMemo`), session
  stashes, the public event cache and legacy secrets. Forget clears every
  `batin.*` key in local+session storage (the old `batin.v1.*` prefix left
  the handle secret and `batin.v2.events.*` behind).
- **Encrypted local stores**: activity/asks/inflight/last-seen/payroll/
  split seal through `sealed-store.ts` — AES-GCM additionalData binds each
  ciphertext to its slot (no transplant between payroll/split/activity),
  monotonic sequence + high-water mark refuse rolled-back envelopes (spent
  claim links do not resurrect). Legacy v1 envelopes read once and upgrade
  on write. Honest limit: an attacker who can rewrite all of localStorage
  can roll back the mark with the envelope; true rollback protection needs
  an external anchor.
- **CSP**: Robinhood RPC (`rpc.testnet.chain.robinhood.com`) added to
  `connect-src`.
- **Phone lookup**: honest disclosure in the UI. The lookup id is an
  unsalted hash of the number; the store holds only
  HMAC(serverKey, id), so a leaked store is not enumerable without the key,
  but the server can test guesses against its own key and anyone can probe
  registration (rate-limited). OPRF/blind lookup was not implemented: it
  needs a server OPRF key ceremony, a protocol change on both sides, and
  registration is off until SMS exists — revisit before phone launch, do
  not launch phone identity on the current lookup without that decision.

## Residuals

- Stellar shield/deposit addresses remain operator-trusted (pinned +
  labelled, not derivable). Mainnet needs a derivable construction or
  scope-out.
- Directory first-claim squatting; unsigned legacy records until owners
  re-claim.
- Local shield proving cost on low-end phones; manual-send fallback stays.
- Sealed-store rollback vs a full-storage attacker (above).
- Phone enumeration vs the server itself (above).
