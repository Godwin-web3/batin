---
title: Status
group: Reference
order: 53
description: What is built, what has been tested, and what has not started.
---

| Part | State |
|---|---|
| Protocol spec | v2.1, draft ([read it](/docs/spec)) |
| Circuit | Built: 12,606 constraints after dropping `aspRoot` (was 22,292). Not the deployed pool. The site still serves the old proving key. |
| Contracts | Deployed on Atlantic-2, source-verified on Sourcify |
| SDK | Apache-2.0 client of the one Atlantic-2 pool |
| Relayer and testnet approval | Running as Vercel functions on this site |
| Web app | Testnet beta |
| Independent audit | Not started |
| Public setup ceremony | Not started |
| Mainnet | Not planned until the two above are done |
| One-reader proof | Not started. A CSV total is not a proof. See [Proofs for one reader](/docs/proofs). |
| Fees | Private transfers are free. A withdrawal pays the relayer fee. |
| Deposit caps | 100 SEI or 500 USDC per deposit; 10,000 SEI and 25,000 USDC for the whole pool. Fixed in the contract. |
| Live health | [/status](/status) |
| Event archive | Verified copy of pool events, because public RPC nodes prune old logs. See [Event archive](/docs/archive). |
| Agents | [batin-mcp](/docs/mcp): per-agent keys and limits, enforced in the server |

## Tested

- End-to-end on Atlantic-2 from Node: deposit, approval, link, claim, both claim races, address payment, restore by scan, withdrawal, refund.
- End-to-end in a headless mobile browser against this site (390 × 844 viewport): see the repository's `apps/web/e2e-results/`.
- Passkey PRF on a physical phone: unlock, and a USDC deposit into the hidden balance.

## Not yet tested

- Proving time on a mid-range phone. The old desktop figure (about 1 second) was the 22,292-constraint circuit. This rebuild was not timed on that machine.
- WalletConnect. Not built; money comes in through the wallet's own Sei address (automatic deposit) or an in-app browser wallet.
- Automatic deposits run only while the app is open. Nothing watches your address in the background, by design: the server never holds keys that can move your money.

## Open before any real value

Audit, public ceremony, deposit caps on mainnet until both of those exist, a governed approval service (multisig or timelock), a shared-state relayer, an event indexer, Poseidon gas optimisation, reproducible app builds, and a licence for the contracts. The SDK is Apache-2.0. Testnet deposits are capped in the pool contract itself (see the table above); the caps are immutable, so raising them means a new pool.
