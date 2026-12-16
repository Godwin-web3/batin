# Payment requests / merchant receive

Anyone — shop, freelancer, friend — asks to be paid with a QR or link:
amount (USDC), purpose, reference, expiry. The payer scans, sees the amount
and purpose pre-filled, and pays from their private balance on Sei, Base,
Elysium or BNB. It lands in the receiver's private balance on that chain.
Claiming is automatic; withdraw to an external wallet any time after.
Capture without trapping: guest to request, user by claim, withdraw always
allowed — no bypass pipe.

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

## Format (v2, no circuit change)

`https://batin.online/r#v2.<base64url(payload)>`
payload = amount 12B (USDC 6dp, 0 = payer chooses) || expiry 6B unix s
(0 = none) || receiver address body 64B || name || purpose || reference
(length-prefixed, capped 32/64/24 bytes). Same `batin1` address on every
pool, so payer chain choice needs no address change. The link holds no
secret and no money: anyone can pay it, only the receiver can spend what
arrives. Name/purpose are unverified text written by whoever made the QR.
Expiry is enforced by the payer app refusing to pay after it — a promise,
not an on-chain rule. v1 requests (`/r#v1.…`, Sei) still parse and pay.

Status/receipt: requests list in Receive and Activity (waiting / paid /
expired / ambiguous-amount), paid matching on Sei by amount+note, other
chains show in balance and Activity. Cancelling removes the local record;
it cannot stop payment to an old QR — expiry does that in the payer app.
Money paid by mistake is sent back from Send (recourse is sender
take-back on unclaimed links; a paid request is settled).

Trust/privacy: testnet only, unaudited, single-party trusted setup.
Private transfer hides amount/recipient on-chain; shield/unshield amounts
and timing are public; pools are small. Solver/relayer/ASP are
Batin-operated in v1. Stellar payer side: pay within Stellar from Send
(request QR payer chains are Sei/Base/Elysium/BNB in v1).
