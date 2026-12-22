---
title: The relayer
group: Concepts
order: 15
description: What the testnet sponsor submits, what it can see, and how it is limited.
---

Someone has to send each transaction and pay its gas. If you send it from your own account, your account is linked to "made a private transaction". So private transfers and claims go through a sponsor, and withdrawals through a fee-taking relayer.

The gas model is meant to be unnoticeable: **private sends and claims are free for the receiver** — fee 0, exact amount, no gas needed, and Batin sponsors the first claim in the beta. Gas is paid for at the edges instead: withdrawal, cash-out, checkout and cross-chain fees fund the sponsor, so receiving never costs anything.

## What it does

| Request | Who pays gas | Rule |
|---|---|---|
| Private transfer or claim (asset 0) | The sponsor | `fee = 0` exactly, `extAmount = 0`, no recipient; the proof must name this relayer |
| Withdrawal / cash-out | The user, through the network fee | `fee` up to the quoted network fee for the asset (0.05 USDC, 0.05 USDG, 75 cNGN); above the quote is refused. Exact-amount by default: recipient gets exactly the amount, fee on top |
| Deposit | Never relayed | The depositor submits it, because the depositor owns the refund |

Every proof commits to the relayer's address through `extDataHash`. A copied proof can be submitted only by that relayer, and changing the relayer breaks the proof.

## What it learns, and what it can't do

It sees your IP address, the time, the nullifiers and commitments, and for withdrawals the recipient. It can refuse or delay a request. It can't redirect funds, change outputs, or take a fee from a private transfer.

## Limits (testnet)

A valid zero-value transfer can be proven from two dummy inputs, so a sponsor that pays for any valid proof can be drained. The free paths are capped: the relayer applies, in order, policy checks, a per-client rate limit (5 sponsored transfers per hour on Sei; 20 requests per minute per IP on the solver relays), a daily sponsor budget (200 sponsored transactions per day per relay, 20 SEI of gas on Sei, 25 deposit-gas drips per day), a check that nullifiers are unspent and the root is known, in-flight de-duplication, and an `eth_call` simulation so a revert never costs gas. Withdrawal, checkout and cross-chain fees refill that budget.

On Vercel these counters live in each function instance, so they are soft. The hard ceiling is the relayer account's balance, which is kept small. See the [relayer API](/docs/relayer-api).

## Gas for USDC deposits

The same account also sponsors gas for one kind of public transaction: a USDC deposit from a wallet's own Sei address when that address has no SEI. It sends just enough SEI for the approval and the deposit, once per address per day, and stops while its own balance is low. It learns that the address is about to deposit USDC, which the deposit makes public anyway.
