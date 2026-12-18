---
title: FAQ
group: Reference
order: 50
description: Short answers to the questions people actually ask.
---

## Is this real money?

No. Batin runs on six testnets: Sei Atlantic-2, Base Sepolia, Stellar testnet, Elysium testnet, BNB testnet and Celo Sepolia. Testnet funds have no value. Elysium and BNB hold MockUSDC, not real USDC.

## Has it been audited?

No. Neither the contracts nor the circuit have had an independent audit. The testnet trusted setup was run by one operator, who could forge proofs. Mainnet needs an audit and a public setup ceremony first.

## Is there a Batin token?

No. No official Batin token has launched. Anything trading under the name is not Batin.

## What exactly is private?

In a private transfer or claim: the amount, the sender and the recipient. Deposits, shield-address arrivals and withdrawals are public. See [Privacy limits](/docs/privacy-limits).

## What is a shield address?

Your public receiving address on each chain, tied to your private balance. Anyone sends normal USDC to it from an exchange or public wallet — no Batin account, no wallet connection — and it shields into your private balance automatically, even while your app is closed. Send only the named token on the named network; a wrong token or network will not shield and may be stuck. Reusing one shield address links arrivals to that address publicly; the amount arriving is public, your balance after shielding is not.

## How do I ask someone to pay me?

In **Receive**, make a payment request QR or link: amount, purpose, reference, expiry. A Batin user pays privately from their balance. A non-user opens it, connects their normal wallet, and pays public USDC that shields straight into your private balance — you do not need to be online. They cannot spend your money.

## What if two people open the same claim link?

The first claim to land wins. The second sees "already claimed" and nothing is lost from their balance. Claim links and QR cash are bearer cash: whoever holds them can claim, and the sender can take them back until claimed.

## Why do I need to wait for approval after depositing?

Deposits join the pool only after an approval service admits them, which keeps the pool from being an open laundering tool. On testnet it approves within seconds. If it never does, the depositor can refund. See [Deposits and approval](/docs/deposits-and-approval).

## Who pays gas for private payments?

On testnet, a sponsor run by this site. If you paid gas from your own account, that account would be linked to the payment. Withdrawals pay a small fee from the withdrawn amount.

## What if I lose my phone?

Restore with your passkey backup on another device, or from your encrypted backup file with your passphrase. Keep both. Without either, nobody can recover the wallet, including us.

## Does WalletConnect work?

Not yet. WalletConnect is deferred to late in the roadmap. Request pages connect injected browser wallets (for example MetaMask) today, and anyone can always pay a shield address by plain transfer without connecting anything.

## Does it work on iPhone?

The app runs in Safari. Passkey unlock needs iOS 18 or later and a passkey provider that supports PRF; otherwise use your passphrase. The app says why when PRF is unavailable.

## Is there a mainnet version?

No. Mainnet needs an audit, a public setup ceremony, stable solver hosting and a governed approval service first. See [Status](/docs/status).
