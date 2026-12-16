# Capability matrix (testnet, 2026-12-16)

What each chain can actually do in the app today. "—" means not wired;
the UI must say so plainly, never silently fall back to another chain.
Elysium and BNB hold MockUSDC (test money, no value) and are never summed
into the unified USDC total.

| Capability | Sei Atlantic-2 | Base Sepolia | Stellar testnet | Elysium testnet | BNB testnet |
|---|---|---|---|---|---|
| Asset | USDC (+SEI) | USDC | USDC (+XLM) | MockUSDC | MockUSDC |
| Private balance in unified total | yes | yes | yes | no (test) | no (test) |
| Add: deposit address + auto-shield | yes | yes | yes (auto account+trustline) | yes | yes |
| Send private to batin1/@name | yes | yes | yes (within Stellar) | yes | yes |
| Send claim link | yes | yes | yes (s1 link) | yes | yes |
| Pay a payment request QR | yes | yes | — (use Send within Stellar) | yes | yes |
| QR cash give | yes | yes | yes | yes | yes |
| QR cash receive (scan/paste) | yes — receiver picks landing chain | yes | yes | yes | yes |
| Withdraw to external wallet | yes (relayer fee) | yes (sponsored) | yes (sponsored, G… address) | yes (sponsored) | yes (sponsored) |
| Claim a link privately here | yes | yes (CCTP) | yes (CCTP) | yes (solver relay) | yes (solver relay) |
| Claim a link to public address here | yes | yes (solver inventory) | — | — | — |
| Cross-chain send out | via claim choice | via claim choice | — not a solver service yet | via claim choice | via claim choice |
| Activity / take-back | yes | yes | yes | yes | yes |
| Payroll / Records | yes | — Sei-only, labelled | — | — | — |

Trust notes that stay in the UI copy: cross-chain legs are solver-carried
(not trustless); destination payouts are public; claim links and QR notes
are bearer cash until claimed; testnet only, unaudited.
