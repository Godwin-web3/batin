---
title: Status
group: Reference
order: 53
description: What is built, what has been tested, and what has not started.
---

| Part | State |
|---|---|
| Protocol spec | v2.1, draft ([read it](/docs/spec)) |
| Circuit | Built: 22,292 constraints, negative test per rule, circomspect run |
| Contracts | Deployed on Atlantic-2, source-verified on Sourcify |
| SDK | The client of the one Atlantic-2 pool. Not on npm until the licence is chosen |
| Relayer and testnet approval | Running as Vercel functions on this site |
| Web app | Testnet beta |
| Independent audit | Not started |
| Public setup ceremony | Not started |
| Mainnet | Not planned until the two above are done |

## Tested

- End-to-end on Atlantic-2 from Node: deposit, approval, link, claim, both claim races, address payment, restore by scan, withdrawal, refund.
- End-to-end in a headless mobile browser against this site (390 × 844 viewport): see the repository's `apps/web/e2e-results/`.
- Passkey PRF on a physical phone: unlock, and a USDC deposit into the hidden balance.

## Not yet tested

- Proving time on a mid-range phone. On a desktop it is about 1 second; expect several times that on a phone.
- WalletConnect. Not built; money comes in through the wallet's own Sei address (automatic deposit) or an in-app browser wallet.
- Automatic deposits run only while the app is open. Nothing watches your address in the background, by design: the server never holds keys that can move your money.

## Open before any real value

Audit, public ceremony, a governed approval service (multisig or timelock), a shared-state relayer, an event indexer, Poseidon gas optimisation, reproducible app builds, and a licence decision.
