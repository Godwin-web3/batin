---
title: FAQ
group: Reference
order: 50
description: Short answers to the questions people actually ask.
---

## Is this real money?

No. Batin runs only on Sei's Atlantic-2 testnet. Testnet SEI and USDC have no value.

## Has it been audited?

No. Neither the contracts nor the circuit have had an independent audit. The circuit has been through circomspect and has negative tests for every rule. The testnet trusted setup was run by one operator.

## What exactly is private?

In a transfer or claim: the amount, the asset, the sender and the recipient. Deposits and withdrawals are public. See [Privacy limits](/docs/privacy-limits).

## Why do I need to wait for approval after depositing?

Deposits join the pool only after an approval service admits them, which keeps the pool from being an open laundering tool. On testnet it approves everything within seconds. If it never does, you can refund. See [Deposits and approval](/docs/deposits-and-approval).

## Who pays gas for private payments?

On testnet, a sponsor run by this site. If you paid gas from your own account, that account would be linked to the payment. Withdrawals pay a small fee from the withdrawn amount.

## How do I ask someone to pay me?

In **Receive**, make a request link and share it. It carries your address and, if you want, an amount and a short note. It does not carry money. Whoever opens it pays you from their hidden balance, privately. They cannot spend yours. You see the payment the next time the app syncs.

## What if two people open the same link?

The first claim to land wins. The second sees "already claimed" and nothing is lost from their balance.

## What if I lose my phone?

Restore from your backup file with your passphrase. Without the file you can't recover the wallet. Nobody can, including us.

## Why no QR codes?

Batin is built for one phone. Addresses, links and backups move through the share sheet.

## Why does the app download 18 MB the first time I pay?

That's the circuit and its proving key. Proofs are made on your phone so your keys never leave it. The files are checked against fixed hashes and cached, so it happens once.

## Does it work on iPhone?

The app runs in Safari. Passkey unlock needs iOS 18 or later and a passkey provider that supports PRF; otherwise use your passphrase. Without PRF the app falls back to a passphrase and says why. Passkey unlock and a USDC deposit have been used on a physical phone.

## Is there a mainnet version?

No. Mainnet needs an audit, a public setup ceremony and a governed approval service first. See [Status](/docs/status).
