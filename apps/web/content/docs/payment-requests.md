---
title: Payment requests
group: Concepts
order: 13
description: A QR or link that asks to be paid. Anyone can pay it; it holds no money and no secret.
---

A payment request is the opposite of a [payment link](/docs/payment-links). The receiver makes it — amount, purpose, reference, expiry — and nothing moves until a payer confirms. The link cannot be spent; anyone who holds it can only pay you.

## Two ways to pay

1. **Privately from Batin.** The payer pays from their private balance on Sei, Base, Elysium, BNB, Celo or Robinhood. It lands in the receiver's private balance on that chain.
2. **From any wallet.** A non-user opens the request, connects their normal browser wallet, and pays the named stablecoin publicly. Batin proves the receiver's private note, the payer's wallet approves and submits, and the money shields straight into the receiver's private balance. The receiver does not need to be online, and the payer needs no Batin account. Manual fallback is the backup address shown in the app (Batin open) on EVM chains, or the Stellar shield address. Do not manually send to an old EVM shield address: those are paused because they can be drained before shielding.

WalletConnect is not built yet; it is deferred to late in the roadmap. Injected browser wallets work today.

## Guest requests

No wallet needed first. At `/request`, fill in amount, name, purpose, reference and expiry, tap once with a passkey, and the QR appears. A shopkeeper who never heard of Batin can be paid the same day; the money lands private by default, and they can withdraw to an external wallet any time after.

## What the payer sees

The exact amount, purpose and reference, the network to pay on, and plain warnings: send only the named token on the named network, the arrival amount is public until it shields, expired requests are refused by the payer app. Name and purpose are unverified text written by whoever made the QR. Expiry is enforced by the payer app, not on-chain.

## Status

Requests list in **Receive** and **Activity** as waiting, paid or expired. Paid matching is by exact amount and is never guessed when two requests share an amount. Cancelling removes the local record; it cannot stop payment to an old QR — expiry does that in the payer app.

## What a request does not hide

Anyone you send the link to learns the amount, purpose and reference you set. A public-wallet payment is a public transfer; after shielding, the receiver's balance and later payments are private.
