---
title: Introduction
group: Start
order: 1
description: What Batin is, what it hides, and what state it is in.
---

<p class="lede">Send normal. Receive private. Claim anywhere. Batin is a private payments network on seven testnets — Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood. Anyone can pay a payment request from an ordinary wallet and it lands in your private balance. Old EVM shield addresses are paused; new ones are live except on Celo (the old ones can be drained, so they are no longer shared); Stellar's still works. Inside a pool, payments reveal no amount and no counterparty. Deposits and withdrawals stay public, because they touch ordinary accounts.</p>

> **Testnet only. Unaudited. Not for real funds.** Sei, Base, Stellar and Celo use testnet USDC; Elysium and BNB use MockUSDC; Robinhood uses MockUSDG, a test token. Native tokens such as SEI are gas only, not a balance. The proving key comes from a single-operator setup, so that operator could forge proofs. On testnet, a Batin-operated service also sweeps shield-address arrivals and carries cross-chain legs, so those steps are not trustless yet. There is no Batin token; anything trading under the name is not Batin.

## The idea in one paragraph

A deposit turns public money into a **note**: a commitment (a hash) in a Merkle tree, whose amount, asset and owner are known only to whoever holds the matching keys. To pay, your phone proves in zero knowledge that it is spending notes it owns, that it creates new notes worth exactly the same, and that nothing else changes. The chain checks the proof and records spent-note tags (nullifiers) and new commitments. Amounts never appear. A withdrawal is the same proof with a public exit: a recipient, an asset and an amount.

## What makes it Batin

- **Shield address (live except Celo; old addresses paused).** The old escrow shield addresses on Sei, Base, Elysium, BNB and Celo can be drained before a payment becomes private, so the app no longer shows or shares them and old saved/shared addresses must not be reused. Rotating to another old address does not help. Use the backup address, a payment request, or your `batin1` address until fixed shield addresses are deployed, then share the new address. Stellar's operator-swept shield address still shields arrivals automatically, receiver offline. The arrival amount is public; after shielding, your balance and payments are private.
- **Payment requests anyone can pay.** A QR or link with amount, purpose, reference and expiry. A Batin user pays privately, or a non-user connects their normal wallet and pays public USDC that shields straight to you. Guest requests need no wallet first ([Payment requests](/docs/payment-requests)).
- **Claim links and QR cash, with recourse.** Pay into a link or printable QR note; the receiver chooses which chain it lands on, privately or to a public address. You can take it back until it is claimed ([Payment links](/docs/payment-links)).
- **Seven pools, one wallet.** Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood each have a shielded pool and a separate anonymity set. Batin is stablecoin-first: USDC on Sei, Base, Stellar and Celo, MockUSDC on Elysium and BNB, MockUSDG (a test token) on Robinhood. Native tokens such as SEI are gas only, never a user-facing balance.
- **Instant or gated deposits, always with a refund.** Base and Robinhood run depth-27 pools where deposits shield instantly, with no approval service (ASP). On the depth-20 pools (Sei, Stellar, Elysium, BNB, Celo) a deposit waits as *pending* until the ASP admits it into the tree; if it never does, only the depositor can take it back ([Deposits and approval](/docs/deposits-and-approval)).
- **Passkey keys and backup.** A random seed is made on the phone, sealed with a passkey, backed up through passkey cloud backup (encrypted blob only), with an encrypted backup file as fallback ([Addresses and keys](/docs/addresses-and-keys)).
- **Address checks.** Wrong-format addresses are blocked before anything sends — an EVM address in a Stellar field, a bad checksum, a truncated address.
- **For businesses: payroll, POS, checkout.** Private payroll with payslips, a phone till at `/pos`, and hosted checkout with an SDK embed for shops and apps. Customers can pay from a normal wallet and the money still lands privately. Phone payments and agent escrow are also available ([Checkout, POS, phone, agents](/docs/checkout), [Payroll](/docs/payroll)).

None of these parts is a new cryptographic primitive. Batin combines established techniques; the [prior art](/docs/prior-art) page says where each comes from.

## Where to go next

- Using it: [Get started on your phone](/docs/quickstart)
- Deciding whether to trust it: [Threat model](/docs/threat-model) and [Privacy limits](/docs/privacy-limits)
- Building on it: [SDK quickstart](/docs/sdk-quickstart) and [Contracts](/docs/contracts)
- The full design: [Protocol spec v2.1](/docs/spec)
