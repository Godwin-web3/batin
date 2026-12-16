# Payment requests / merchant receive

Anyone — shop, freelancer, friend — asks to be paid with a QR or link:
amount (USDC), purpose, reference, expiry. The payer scans, sees the amount
and purpose pre-filled, and chooses how to pay:

1. **Privately from Batin** — from their private balance on Sei, Base,
   Elysium or BNB; lands in the receiver's private balance on that chain.
2. **From any wallet** (v3 requests) — normal USDC from any external
   wallet or exchange, on Sei, Base, Stellar, Elysium (MockUSDC) or BNB
   (MockUSDC), sent to the receiver's public deposit address carried in
   the QR. No Batin wallet needed to pay. It auto-shields into the
   receiver's private balance when their app next opens (from 0.5 USDC,
   gas sponsored on testnet, Stellar account + USDC trustline prepared at
   request creation). The arrival is public until it shields — the payer
   page says so, shows the exact amount/reference, warns on wrong
   network/amount, refuses expired requests, and polls the deposit
   address to show waiting → arrived → shielded. Wrong-network sends
   cannot be pulled back; a wrong amount still shields but may not match
   the request (receiver matching is exact-amount, unique only).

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

## Deposit onboarding: your address, but private

You don't send money to Batin. You send USDC to your own public deposit
address (one per chain, derived from your seed, same EVM address on
Sei/Base/Elysium/BNB) and it shields itself into your private balance
(auto-shield from 0.5 USDC, gas sponsored on testnet, ASP approval before
spendable). Honest limits: the arrival is public until it shields —
anyone can see it landed; after shielding and approval, what you do with
it is private. Refunds go back to the depositing account; auto-shield
pauses for a refunded amount so it doesn't loop.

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

Trust/privacy: testnet only, unaudited, single-party trusted setup.
Private transfer hides amount/recipient on-chain; shield/unshield amounts
and timing are public; pools are small. Solver/relayer/ASP are
Batin-operated in v1. Stellar payer side: pay within Stellar from Send
(request QR payer chains are Sei/Base/Elysium/BNB in v1).
