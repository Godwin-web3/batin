---
title: FAQ
group: Reference
order: 50
description: Short answers to the questions people actually ask.
---

## Is this real money?

No. Batin runs on seven testnets: Sei Atlantic-2, Base Sepolia, Stellar testnet, Elysium testnet, BNB testnet, Celo Sepolia and Robinhood Chain testnet. Testnet funds have no value. Sei, Base, Stellar and Celo use testnet USDC; Elysium and BNB use MockUSDC; Robinhood uses MockUSDG, a test token. Native tokens such as SEI are gas only, not a balance.

## Has it been audited?

No. Neither the contracts nor the circuit have had an independent audit. The testnet trusted setup was run by one operator, who could forge proofs. Mainnet needs an audit and a public setup ceremony first.

## Is there a Batin token?

No. No official Batin token has launched. Anything trading under the name is not Batin.

## What exactly is private?

In a private transfer or claim: the amount, the sender and the recipient. Deposits, shield-address arrivals and withdrawals are public. See [Privacy limits](/docs/privacy-limits).

## What is a shield address?

Your public receiving address on each chain, tied to your private balance. Anyone sends normal USDC to it from an exchange or public wallet — no Batin account, no wallet connection — and it shields into your private balance automatically, even while your app is closed. Send only the named token on the named network; a wrong token or network will not shield and may be stuck. Reusing one shield address links arrivals to that address publicly; the amount arriving is public, your balance after shielding is not.

**Old EVM shield addresses are paused; new ones are live on all seven chains.** The old escrow addresses on Sei, Base, Elysium, BNB and Celo — standing, fresh, and rotated alike — can be drained before a payment becomes private, so the app no longer shows or shares them. Do not send to an old one you saved or shared earlier, and tell anyone who has one to stop. Rotating to another old address does not help; use the backup address in the app, a payment request, or your `batin1` address share the new shield address shown in the app instead. Stellar's shield address is operator-swept, not an escrow, and still works.

## How do I ask someone to pay me?

In **Receive**, make a payment request QR or link: amount, purpose, reference, expiry. A Batin user pays privately from their balance. A non-user opens it, connects their normal wallet, and pays public USDC that shields straight into your private balance — you do not need to be online. They cannot spend your money.

## What if two people open the same claim link?

The first claim to land wins. The second sees "already claimed" and nothing is lost from their balance. Claim links and QR cash are bearer cash: whoever holds them can claim, and the sender can take them back until claimed.

## Why do I need to wait for approval after depositing?

On every EVM testnet, you don't: the depth-27 pools shield deposits instantly, with no approval service. On Stellar (depth 20) deposits join only after an approval service (ASP) admits them; on testnet it approves within seconds, and if it never does, the depositor can refund. See [Deposits and approval](/docs/deposits-and-approval).

## Who pays gas for private payments?

A sponsor run by Batin. If you paid gas from your own account, that account would be linked to the payment. Private sends and claims are free for the receiver — exact amount, no gas needed, and Batin sponsors your first claim in the beta. The gas is funded at the edges: withdrawals and cash-out pay a quoted network fee in the stablecoin (0.05 USDC, exact-amount by default, so the recipient still gets exactly what you typed), and checkout and cross-chain fees contribute too. Free sends are capped by a daily sponsor budget and rate limits so nobody can drain the sponsor.

## What if I lose my phone?

Restore with your passkey backup on another device, or from your encrypted backup file with your passphrase. Keep both. Without either, nobody can recover the wallet, including us.

## A wallet is locked on this device and I want to start fresh. How do I reset?

On the locked screen, tap **Create new wallet / Erase this device wallet**, read the warning, type **ERASE**, and confirm. Back up first: if that wallet has money and you have no passkey backup and no backup file with its passphrase, erasing makes the money unrecoverable. Erasing clears only Batin's data in this browser and returns to onboarding; it does not delete your passkey, any passkey cloud backup, or a saved backup file, and it does not move or delete money on-chain. With a backup, you can still restore the old wallet later instead of keeping the new one.

## Does WalletConnect work?

Not yet. WalletConnect is deferred to late in the roadmap. Request pages connect injected browser wallets (for example MetaMask) today, and anyone can pay the backup address shown in the app by plain transfer without connecting anything. Do not plain-send to an old EVM shield address; those are paused because they can be drained.

## Does it work on iPhone?

The app runs in Safari. Passkey unlock needs iOS 18 or later and a passkey provider that supports PRF; otherwise use your passphrase. The app says why when PRF is unavailable.

## Can a business use it?

Yes, on testnet: private payroll with payslips, a point-of-sale till on a phone, and hosted checkout for a shop or app. Customers can pay from a normal wallet and the money lands in the business's private balance. Payroll runs from private balances. See [Payroll](/docs/payroll) and [Checkout, POS, phone, agents](/docs/checkout).

## Who do I have to trust?

More than the marketing version of privacy usually admits. The single operator who ran the testnet trusted setup could forge proofs. A Batin-operated watcher sweeps shield-address arrivals, an approval service admits deposits on Stellar and the old exit-only pools (the live EVM pools have none), and a solver carries cross-chain legs — each can delay or refuse its step. Circle can freeze USDC held by a pool. The [threat model](/docs/threat-model) lists this in full.

## Is there a mainnet version?

No. Mainnet needs an audit, a public setup ceremony, stable solver hosting and screening at the edges first. See [Status](/docs/status).
