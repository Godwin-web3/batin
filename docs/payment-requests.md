# Payment requests / merchant receive

Anyone — shop, freelancer, friend — asks to be paid with a QR or link:
amount (USDC), purpose, reference, expiry. The payer scans, sees the amount
and purpose pre-filled, and chooses how to pay:

1. **Privately from Batin** — from their private balance on Sei, Base,
   Elysium or BNB; lands in the receiver's private balance on that chain.
2. **From any wallet** — a non-user connects their normal browser wallet
   (injected; WalletConnect deferred) and pays public USDC. Batin proves
   the receiver's private note (proof binds chain/token/amount/receiver,
   never touches funds), the payer wallet approves and submits, ASP
   approval follows, and the money shields straight into the receiver's
   private balance, receiver offline. Manual fallback: plain-send to the
   receiver's backup address on EVM chains (old EVM shield addresses are
   paused — vulnerable to a sweep/refund drain, not published, must not be
   reused) or to the Stellar shield address. No Batin
   wallet needed to pay. Arrival amount is public until it shields; the
   payer page shows exact amount/reference, warns on wrong network/token,
   refuses expired requests, and tracks waiting → arrived → shielded.
   Wrong-network sends cannot be pulled back; a wrong amount still
   shields but may not match the request (matching is exact, unique only).

Claiming is automatic; withdraw to an external wallet any time after.
Capture without trapping: guest to request, user by claim, withdraw always
allowed — no bypass pipe. Older v2 QRs are private-payment only; the
payer page says to ask for a new QR for any-wallet payment.

## Guest flow (`/request`)

No wallet needed first. Fill in amount/name/purpose/reference/expiry, one
passkey tap creates the claim identity (wallet seed sealed on the device,
passkey cloud backup on), QR appears. No balance, no onboarding tour.
A shopkeeper who never heard of Batin can be paid the same day; the next
customer, they already have a balance and put their own QR on the counter.
Payments onboard merchants; nobody pitches them.

Payer-driven flow: a Batin user paying a shop shows the Send-link QR;
shopkeeper scans with their camera, claim page creates their wallet,
money lands privately.

## Shield address: your address, but private (paused on EVM chains)

**Do not copy, share, or send to an old EVM shield address.** The deployed
escrows on Sei, Base, Elysium, BNB and Celo (standing, fresh, and rotated
alike) can be drained before a payment becomes private, so the app no
longer publishes them; rotating to another old address does not help. Use
the fallback public deposit (backup) address, which shields while the app
is open, a payment request, or a `batin1` address until fixed factories
are deployed, then rotate by sharing the new address. Stellar's
operator-swept shield address still works: plain USDC shields into the
private balance automatically, receiver offline (from 0.5 USDC, ASP
approval before spendable, failed approvals retry). Honest limits: the
arrival is public — sender, amount, address; reusing one shield address
links arrivals to it; after shielding, your balance and payments are
private. Testnet sweep is operator-carried; bonded sweeper is the
mainnet shape. Wrong token/network will not shield and may be stuck;
address validation blocks wrong-format destinations in-app.

## Format (v2/v3, no circuit change)

`https://batin.online/r#v2.<base64url(payload)>`
payload = amount 12B (USDC 6dp, 0 = payer chooses) || expiry 6B unix s
(0 = none) || receiver address body 64B || name || purpose || reference
(length-prefixed, capped 32/64/24 bytes). Same `batin1` address on every
pool, so payer chain choice needs no address change. The link holds no
secret and no money: anyone can pay it, only the receiver can spend what
arrives. Name/purpose are unverified text written by whoever made the QR.
Expiry is enforced by the payer app refusing to pay after it — a promise,
not an on-chain rule. v1 requests (`/r#v1.…`, Sei) still parse and pay.

v3 (`/r#v3.…`, created when deposit addresses are known) appends
evmDeposit 20B (receiver's public EVM deposit address, same on
Sei/Base/Elysium/BNB; zero = none) || stellarLen 1B || Stellar deposit
address. Deposit addresses are public by nature; publishing them in the
QR links that request to the receiver's deposit address on-chain once
paid externally. Private Batin payment does not use them.

Status/receipt: requests list in Receive and Activity (waiting / paid /
expired / ambiguous-amount), paid matching on Sei by amount+note;
any-wallet payments match by the auto-shield deposit activity (exact
amount, after the ask, unique only — ambiguous amounts never guessed,
paid chain recorded); other private payments show in balance and Activity. Cancelling removes the local record;
it cannot stop payment to an old QR — expiry does that in the payer app.
Money paid by mistake is sent back from Send (recourse is sender
take-back on unclaimed links; a paid request is settled).

Trust/privacy: testnet only, unaudited, single-party trusted setup, no
Batin token launched. Private transfer hides amount/recipient on-chain;
shield/unshield amounts and timing are public; pools are small.
Solver/relayer/ASP and the shield-address sweeper are Batin-operated in
v1. Stellar request payer side: manual shield-address send, or pay within
Stellar from Send.
