# Capability matrix (testnet, 2026-12-18)

What each chain can actually do in the app today. "—" means not wired;
the UI must say so plainly, never silently fall back to another chain.
Elysium and BNB hold MockUSDC (test money, no value) and are never summed
into the unified USDC total. Celo Sepolia holds real testnet USDC
(`0x01C5C0122039549AD1493B8220cABEdD739BC44E`, 6dp) and counts in the total
like Base; depth-27 pool redeployed 2026-12-24 at block 44837592 and proof-passed (shield/send/claim/withdraw/exit/sweep)
(shield 1 -> ASP approve -> unshield 0.4, `deployments/celo-sepolia.json`).
Solver Celo inventory comes from the Circle faucet; no CCTP route to Celo
has been verified, so private claiming into Celo is solver-carried.

| Capability | Sei Atlantic-2 | Base Sepolia | Stellar testnet | Elysium testnet | BNB testnet | Celo Sepolia |
|---|---|---|---|---|---|---|
| Asset | USDC (+SEI) | USDC | USDC (+XLM) | MockUSDC | MockUSDC | USDC (real testnet) |
| Private balance in unified total | yes | yes | yes | no (test) | no (test) | yes |
| Add: shield address (public in, private out, receiver offline) | **paused — old pool has no instant shield(); successor factory needs a new depth-27 multi-asset pool** | yes (successor factories asset 2/3) | yes (auto account+trustline) | **paused — same old-pool blocker** | **paused — same** | **paused — same** |
| Add: optional rotating/fresh shield addresses | **paused** | **paused (standing successor address only)** | yes | **paused** | **paused** | **paused** |
| Add: fallback deposit address + auto-shield (app open) | yes | yes | yes | yes | yes | yes |
| Address validation (format/checksum/cross-format block) | yes | yes | yes | yes | yes | yes |
| Send private to batin1/@name | yes | yes | yes (within Stellar) | yes | yes | yes |
| Send claim link | yes | yes | yes (s1 link) | yes | yes | yes |
| Pay a payment request QR privately | yes | yes | — (use Send within Stellar) | yes | yes | yes |
| Pay a request from a public wallet (connect, shields to receiver) | yes | yes | manual shield-address send | yes | yes | yes |
| QR cash give | yes | yes | yes | yes | yes | yes |
| QR cash receive (scan/paste) | yes — receiver picks landing chain | yes | yes | yes | yes | yes |
| Withdraw to external wallet | yes (relayer fee) | yes (sponsored) | yes (sponsored, G… address) | yes (sponsored) | yes (sponsored) | yes (sponsored) |

Withdraw is one canonical flow on every chain: balance + sync state, amount with Max, paste/scan destination with cross-format validation, review summary (fee and network named), tracker, result with explorer link. Split-note amounts offer Combine up front. Sei charges the relayer fee from the private balance; the other five are sponsor-paid on testnet. Sponsor calls and receipt waits are time-bounded and fail plainly with the hash.
| Claim a link privately here | yes | yes (CCTP) | yes (CCTP) | yes (solver relay) | yes (solver relay) | yes (solver inventory, no CCTP) |
| Claim a link to public address here | yes | yes (solver inventory) | — | — | — | — |
| Cross-chain send out | via claim choice | via claim choice | — not a solver service yet | via claim choice | via claim choice | — no CCTP route verified |
| Activity / take-back | yes | yes | yes | yes | yes | yes |
| Payroll + payslips (chain logos in selector/review) | yes | yes | yes | yes (MockUSDC) | yes (MockUSDC) | yes |
| Records | yes | — Sei-only, labelled | — | — | — | — Sei-only, labelled |
| Agent payments (MCP, per-agent limits/escrow) | yes (SEI+USDC) | — | — | — | — | yes (USDC only, `BATIN_CHAIN=celo-sepolia`) |

EVM shield-address pause: old escrow addresses (standing/fresh/rotated) can
be drained via the sweep/refund fee loop, so the app shows the backup
address instead and warns against reusing saved/shared old addresses;
rotating within the old factories does not help. Fixed factories are not
deployed yet. Stellar is operator-swept, not escrow, and unaffected.

Trust notes that stay in the UI copy: cross-chain legs are solver-carried
(not trustless); shield-address sweep is operator-carried on testnet;
destination payouts and shield arrivals are public; claim links and QR
notes are bearer cash until claimed; WalletConnect deferred; no Batin
token has launched; testnet only, unaudited.
