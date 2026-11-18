---
title: Prior art
group: Reference
order: 52
description: Where each part of Batin comes from, and what else exists in the category.
---

Batin claims no new cryptographic primitive. Each part follows published work.

| Batin part | Comes from |
|---|---|
| 2-in-2-out join-split with a signed `extAmount`, `extDataHash` binding, on-chain encrypted outputs | Tornado Cash Nova |
| Asset committed inside the note; any historical root accepted | Railgun |
| `publicAssetId` is the note asset on entry/exit and 0 for private sends | Aztec Connect |
| Approval service plus a refund for unapproved deposits | Privacy Pools (0xbow); Batin uses a simplified gated-insertion variant |
| In-band note encryption with an ephemeral DH key, a KDF and ChaCha20-Poly1305 | Zcash Sapling / Orchard |
| Bearer payment links | Tornado deposit notes as bearer secrets; Privacy Pools v2 payment requests |

Licences were respected: Privacy Pools v2 is BUSL-1.1 and Railgun is UNLICENSED, so neither was forked. Their designs were read, not copied.

## Similar products (checked 17–18 November 2026)

Listed neutrally. The differences are in design or deployment, not novelty claims.

- **Privacy Pools v2**: an ASP-screened pool with private transfers on several EVM chains, not Sei. Batin's approval and refund are a simpler gated-insertion variant.
- **murk.finance**: a private pool on Monad with screened deposits; the closest prior art to Batin's approval step.
- **Hinkal**: shielded accounts and stealth addresses on several EVM chains.
- **Railgun**: a multi-token shielded system on Ethereum and other EVM chains.
- **Styx**: private SOL payments on Solana devnet with on-device STARK proofs and post-quantum note encryption.
- **Nyx Privacy**: a Solana shielded pool with a similar primitive stack (Groth16, Poseidon, ChaCha20).
- **nyx.money**: a passkey wallet on Aztec.
- **Murk**: a private wallet on Solana mainnet.
- **Shield**: a private wallet on Aleo.
- **Opaque**: fixed-denomination ring-style notes on several chains (testnet).
- **Brume**: a Solana wallet whose shielded balance is in beta; its own disclosure says amounts aren't hidden yet.

What Batin puts together, as far as the team has checked: a shielded pool deployed on Sei, phone-first PRF-sealed keys, chain-bound payment links with defined race behaviour, gated-insertion refunds, and asset-private SEI/USDC transfers.
