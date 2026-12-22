---
title: Withdrawals
group: Concepts
order: 14
description: Leaving the pool, the network fee, and how withdrawals get linked.
---

A withdrawal (unshield) is a join-split with a public exit: `publicAssetId` names the asset, `extAmount` is negative, and `recipient` receives the funds. It is submitted by the relayer, which takes the quoted network fee in the withdrawn asset. Private sends and claims carry no fee at all — the receiver gets the exact amount and needs no gas. Cash-out is where gas gets paid for, together with checkout and cross-chain fees.

| Asset | Quoted network fee |
|---|---|
| USDC | 0.05 USDC |
| USDG | 0.05 USDG |
| cNGN | 75 cNGN |

Exact-amount is the default: the recipient receives exactly the amount and the fee is taken on top from your private balance. A deducted option takes the fee out of the amount instead. The sponsor refuses any withdrawal whose fee is above the quote, so a proof can never quietly take more. The $1 exit drill is sponsored in the beta and exits exactly $1; an emergency exit is still submitted by your own backup address, which needs a little native gas — no Batin service can submit it for you.

## What it reveals

Recipient, asset, exact amount, fee, relayer and time. The change note it creates is labelled with the asset. What it doesn't reveal is which notes paid for it.

## How withdrawals get linked anyway

Cryptography hides the path between a deposit and a withdrawal. Behaviour can still give it away.

- **Matching amounts.** 37.12 in and 37.12 out is linkable by anyone. Use round amounts, and split large exits.
- **Timing.** A withdrawal minutes after a deposit, in a quiet pool, is easy to pair. Wait.
- **Addresses.** Withdrawing to the account that deposited links the two. The app warns when you pick your funding account.
- **A small pool.** On testnet the anonymity set is tiny. It is only as large as real usage.

## The two-note limit

The circuit spends at most two notes per transaction. If your balance is spread across many notes, the largest single withdrawal is your two biggest notes minus the fee. **Combine notes** in Settings merges your two largest notes into one with a private self-payment.
