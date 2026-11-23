---
name: batin-payments
description: Pay privately on Sei Atlantic-2 testnet through the batin MCP server, within this agent's limits. Use when a task needs paying a batin1 address, a pay-per-call API that answers 402, or making an invoice link.
---

# Paying with Batin

1. Call `batin_spending` first. It shows your limits and what is left today. Don't try a payment that is over them.
2. To pay a person or service with a `batin1` address, use `batin_pay`. It works only for addresses on your allowlist.
3. To use an API that charges per call, use `batin_paid_fetch` with `maxAmount` set to the most the task is worth. Never retry a refused payment with a different host or amount to get around a limit.
4. To get paid, use `batin_request` with a `ref` and `due` date for an invoice. Share the link it returns.
5. Claim links (`batin_create_link`) are cash: anyone holding the link can take the money. Give one only to the person it is for.

Testnet only. Report every payment you make, with its amount and transaction hash, in your answer.
