---
title: Proofs for one reader
group: Concepts
order: 17
description: What a checked total would be, and why Batin does not pretend to have one.
---

A results file is a note you wrote down. It is not a proof. Anyone can edit a CSV. A person you did not pay cannot check it against the chain, because a private transfer does not carry a name or an amount.

The proof worth adding later shows one fact to one reader:

- you hold at least an amount, without showing the real balance
- a payment of at least an amount happened
- a payroll run paid a total, and how many people, without showing who got what

The reader, the expiry, the chain and the pool have to be part of the proof. Change any of them and it must fail. They would check it in a browser, with no wallet. A viewing key is the wrong tool: it shows the whole history and cannot be taken back.

That proof is **not built**. A circuit that only adds up numbers you typed would let anyone claim a total they never paid. A real one has to be bound to the notes that run actually spent, and it needs its own ceremony. The join-split that pays people does not do this. Until that circuit exists, do not tell an accountant the app can prove a payroll.

What you can hand someone today is the transaction hash of each payment, plus the results file, and your word for the names. The hash shows a private transfer landed. It does not show the amount.
