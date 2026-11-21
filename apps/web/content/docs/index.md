---
title: Introduction
group: Start
order: 1
description: What Batin is, what it hides, and what state it is in.
---

<p class="lede">Batin is a private payments vault on Sei EVM. SEI and USDC sit in one shielded pool. Inside it, payments reveal no amount, no asset and no counterparty. Deposits and withdrawals stay public, because they touch ordinary accounts.</p>

> **Testnet only.** Batin runs on Sei Atlantic-2 (chain 1328). It is unaudited. Its proving key comes from a single-operator setup, so the person who ran that setup could forge proofs. Use test funds.

## The idea in one paragraph

A deposit turns public money into a **note**: a commitment (a hash) in a Merkle tree, whose amount, asset and owner are known only to whoever holds the matching keys. To pay, your phone proves in zero knowledge that it is spending notes it owns, that it creates new notes worth exactly the same, and that nothing else changes. The chain checks the proof and records two spent-note tags (nullifiers) and two new commitments. Amounts and assets never appear. A withdrawal is the same proof with a public exit: a recipient, an asset and an amount.

## What makes it Batin

- **One pool, two assets.** SEI and USDC share one tree. A private transfer doesn't reveal which of the two it moves ([Spec §2, §5](/docs/spec#s2)).
- **Payment links.** You can pay into a link instead of an address. Whoever opens it claims the money, gas-free on testnet. The secret lives in the URL fragment, which browsers don't send to servers ([Payment links](/docs/payment-links)).
- **Payroll.** A list of people is paid from the same pool, one private transfer each. A blank address becomes a claim link. A payday reminder stays on the phone and never pays by itself ([Private payroll](/docs/payroll)).
- **Gated deposits with a refund.** A deposit waits as *pending* until an approval service (ASP) admits it into the tree. If it never does, only the depositor can take it back ([Deposits and approval](/docs/deposits-and-approval)).
- **Phone-first keys.** A random seed is made on the phone, sealed with a passkey's PRF output where available, and backed up to a file sealed with your passphrase ([Addresses and keys](/docs/addresses-and-keys)).
- **No owner.** The contracts have no admin, no pause and no upgrade path.

None of these parts is a new cryptographic primitive. Batin combines established techniques; the [prior art](/docs/prior-art) page says where each comes from.

## Where to go next

- Using it: [Get started on your phone](/docs/quickstart)
- Deciding whether to trust it: [Threat model](/docs/threat-model) and [Privacy limits](/docs/privacy-limits)
- Building on it: [SDK quickstart](/docs/sdk-quickstart) and [Contracts](/docs/contracts)
- The full design: [Protocol spec v2.1](/docs/spec)
