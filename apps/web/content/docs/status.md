---
title: Status
group: Reference
order: 53
description: What is built, what has been tested, and what has not started.
---

| Part | State |
|---|---|
| Chains | Seven testnets live: Sei Atlantic-2, Base Sepolia, Stellar testnet, Elysium testnet (MockUSDC), BNB testnet (MockUSDC), Celo Sepolia (USDC), Robinhood Chain testnet (MockUSDG, a test token). Each pool is a separate anonymity set. Batin is stablecoin-first; native tokens such as SEI are gas only, not a balance. |
| Pools | Base Sepolia and Robinhood Chain testnet run depth-27 multi-asset pools: deposits shield instantly, no approval service (ASP). Sei, Stellar, Elysium, BNB and Celo remain depth 20 with ASP-approved deposits. |
| Shield address | **Paused on EVM chains** (Sei, Base, Elysium, BNB, Celo): the old escrow addresses can be drained before a payment becomes private, so the app no longer shows or shares them and old saved/shared addresses must not be reused. Rotating to another old address does not help. Use the backup address (app open), a payment request, or a `batin1` address until fixed shield addresses are deployed, then share the new address. Stellar's operator-swept shield address is live and unaffected. |
| Payment requests | Live. Private Batin payment, or non-user connect-wallet public payment that shields to the receiver. Guest requests at `/request` need no wallet first. |
| Claim links / QR cash | Live, with sender take-back until claimed. Receiver chooses landing chain. |
| Business tools | Private payroll with payslips, phone point of sale, and hosted checkout with SDK embed, on testnet. Payroll runs from private balances. |
| Passkey backup | Live. Encrypted blob only, cross-device restore proven; backup file kept as fallback. |
| Address validation | Live. Wrong-format, bad-checksum and truncated addresses blocked before sending, on every chain. |
| Activity | Unified across chains, encrypted sync across devices, deposits backfilled on sync including shield-address arrivals. |
| Stellar archive | Pool events archived with root integrity checks and refreshed daily, because Stellar RPC retention is about 7 days. |
| Protocol spec | v2.1, draft ([read it](/docs/spec)) |
| Independent audit | Not started. Required before mainnet. |
| Public setup ceremony | Not started. Required before mainnet. |
| Batin token | Not launched. No official token exists. |
| WalletConnect | Not built. Deferred to late in the roadmap; injected wallets work on request pages today. Plain transfers go to the backup address while Celo shield addresses are paused (new ones are live on the other EVM chains). |
| Mainnet | Not live — NO-GO. Gated on audit, ceremony, stable solver hosting, screening at the edges, emergency exit, and the full go/no-go list in the repo's `docs/mainnet-freeze-checklist.md`. No audit or ceremony has started. |
| Live health | [/status](/status) details the Sei pool; other pools report in the app sync line. |

## Honest limits

Testnet only, unaudited, single-party trusted setup — the setup operator could forge proofs. Cross-chain legs are solver-carried, not trustless, and a Batin-operated watcher sweeps shield-address arrivals on testnet. Both operators can delay or refuse a step; neither is presented as trustless. Shield/unshield amounts and timing are public; anonymity sets are small on testnet. Records are Sei-only and labelled as such. Stellar payment-request payer side goes through Send within Stellar. The solver runs on a VM behind a rotating tunnel, so cross-chain and shield-address services can have short safe gaps; links are never silently spent.
