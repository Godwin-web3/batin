# Stablecoin-agnostic architecture

> **Superseded in part (2026-12-21, later same day):** after checking how
> Railgun / Privacy Pools v2 / Penumbra / Namada handle multiple assets,
> Godwin chose ONE shared multi-asset pool per chain over one pool per
> asset. See `docs/multi-asset-pool.md` for the implemented design. The
> issuer-risk, cNGN partner-first and registry analysis below still applies;
> the "one pool per (chain, asset)" core rule does not.

Decision (Godwin, 2026-12-21): Batin is not capped to USDC. Any credible
stablecoin can be a Batin settlement asset: USDC default, USDG on Robinhood
Chain, cNGN for naira, others later. "Send normal. Receive private. Claim
anywhere" is asset-agnostic; the asset is a property of a pool, not of Batin.

## Core rule: one pool per (chain, asset)

- A pool holds exactly one ERC-20 stablecoin (plus optionally native gas
  asset, disabled for beta). Notes never mix assets inside a tree.
- Why separate pools, not one multi-asset pool: issuer freeze/seize, depeg,
  decimals, caps, and anonymity set are per-asset risks. A frozen or
  depegged asset must never contaminate another asset's backing or trap its
  exits. Separate pools also keep the circuit unchanged: assetId stays a
  small constant, conservation is per-pool.
- Trade-off accepted: anonymity set fragments per asset/chain. Mitigation is
  routing defaults (USDC first) and honest UI ("private within this pool"),
  not commingling unlike risks. Shared anonymity pool remains design-only.

## Freeze implication (must decide before contract deploy)

Current freeze-branch pool hardcodes `ASSET_USDC = 2`, immutable `usdc`,
`maxDepositUsdc/poolCapUsdc/minDepositUsdc`, and a `decimals == 6` guard.
Two paths:

1. **Generalize names before freeze (recommended).** Rename to
   `ASSET_TOKEN = 2`, `token`, `maxDepositToken/poolCapToken/minDepositToken`,
   keep `decimals == 6` guard for v1 (USDC, USDG, cNGN are all 6dp), add
   immutable `assetDecimals` readback = 6. Same bytecode shape, honest
   naming, one audit covers every asset deployment. SDK `ASSET_USDC` becomes
   `ASSET_TOKEN` with per-pool symbol from registry.
2. Keep USDC names and deploy the same contract for USDG/cNGN. Works
   mechanically, but explorers/auditors/users read "usdc" on a cNGN pool:
   confusion and audit questions forever on a non-upgradeable contract.

Either way: **no circuit change, no ceremony change.** Asset generalization
is naming + registry + caps, not cryptography. Do it before freeze, because
renaming after deploy means a new pool generation.

Decimals policy v1: 6dp stablecoins only, enforced in constructor. An 18dp
stablecoin later = new pool generation with its own caps/min-deposit math,
never a silent reinterpretation. Amounts in notes are raw token units;
UI formats by registry decimals; fiat display is indicative only.

## Asset registry (offchain, signed config)

One registry entry per pool, shipped in app/SDK config, hash-pinned in docs:

| Field | Example |
|---|---|
| chainId, chain name | 4663 Robinhood Chain |
| asset symbol / name | USDG / Global Dollar |
| token contract | 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 |
| issuer | Paxos / Global Dollar Network |
| decimals | 6 |
| pool, factory, verifier | per deployment |
| caps: poolCap, maxDeposit, minDeposit | per asset, see below |
| sunset | depositsCloseAt |
| issuer controls | freeze/wipe/pause/upgrade: yes/no + source |
| redemption | who can redeem, where (bank/exchange/partner) |
| routes | Relay/CCTP/native bridge support |
| status | beta / live / sunset / exit-only |

Registry is the single source for UI naming: balances show symbol + chain
("USDG · Robinhood", "cNGN · Base", "USDC · Base"), never a merged "$"
total across issuers without a per-asset breakdown. A dollar total may be
shown as estimate; naira is never folded into a dollar number silently.

## Issuer freeze/seize risk (the real cost of any stablecoin)

Every fiat stablecoin issuer can freeze the pool address itself. If that
happens, that pool's backing is trapped regardless of ZK correctness;
emergency exit cannot override the token contract. This is true for USDC
(Circle), USDG (Paxos can freeze/pause; verified in Paxos docs summaries),
and cNGN (WrappedCBDC: freeze/wipe/pause/mint/upgrade controls reported).
Batin cannot remove this risk; it can only bound and disclose it:

- Per-asset pool caps bound blast radius. Beta caps stay small per pool;
  raising a cap = successor pool, never an admin knob.
- Diversification is a feature: USDC + USDG + cNGN pools mean one issuer
  action does not freeze all Batin balances.
- UI/docs state plainly per asset: "Issuer can freeze this pool. Batin
  cannot unfreeze it." No "censorship-proof money" claim for fiat assets.
- Screening at edges (invites, ramps, checkout, cash-out) reduces the chance
  a pool becomes a freeze target; core pool stays permissionless (no ASP).
- Incident playbook per asset: stop new deposits in app config, keep exits
  open, publish issuer correspondence, migrate users to another asset/chain.

## Caps per asset

Caps are denominated in the asset, sized by issuer risk + liquidity +
redemption depth, not one global number:

- USDC (Base/Sei): beta pool cap ~$2,500, $100/user guidance, $50/tx
  guidance (existing plan), immutable poolCap/maxDeposit onchain.
- USDG (Robinhood): same beta shape, separate cap; verify Relay/bridge
  liquidity and Paxos redemption access before raising.
- cNGN: cap in naira (e.g. ₦ pool cap sized to partner redemption depth);
  minDeposit in naira must still beat leaf-fee/gas dust economics: at
  ~₦1,500/$ a $0.001 leaf fee is ~₦1.5, so min shield should be ≥ ₦500.
- minDeposit is anti-dust, per asset; leaf fee stays native-gas denominated.

## Cross-chain: same-asset first, swap is a different product

- Same asset, different chain (USDC Base→Sei): Relay-first into fresh shield
  escrow, CCTP fallback/rebalancing. Receiver claims same asset privately.
- Different asset (USDC Base → USDG Robinhood, USDC → cNGN): that is a swap
  + bridge. Relay can route some pairs; where it cannot, solver/DEX quote
  with explicit rate, fee, slippage, and destination asset confirmation.
  Never silent reroute, never present a swap as a same-asset claim.
- Claim links encode asset + chain; receiver may choose another supported
  chain for the same asset, or accept a quoted swap to another asset.
- cNGN cross-chain: issuer lock-and-mint across chains (Base/BSC/Celo/
  Ethereum/Polygon/Solana reported); prefer issuer-native contracts, never
  third-party wrapped copies. Relay support for cNGN routes must be verified
  per pair; assume not supported until proven.

## Robinhood USDG verification checklist

- Token: USDG 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168, chain 4663,
  6 decimals, Paxos/Global Dollar Network; cross-check Paxos docs +
  Robinhood token contracts page + on-chain name/symbol/decimals before
  hardcoding. Beware impostor USDG tokens and the separate OFT wrapper.
- Testnet 46630: no official USDG assumed; use MockUSDG labelled as such.
- Verify Relay route support, bridge liquidity, gas sponsorship (ETH),
  explorer verification, and Paxos freeze/pause terms in writing.
- Robinhood-first is viable as audience expansion; Base USDC remains the
  trust-beta default unless Godwin chooses audience first.

## cNGN partner/issuer risk

- Issuer: WrappedCBDC Ltd (Africa Stablecoin Consortium), SEC Nigeria ARIP
  incubation status reported; reserves in naira bank deposits/money-market/
  T-bills with monthly examinations reported. Verify current status,
  reserve reports, and contract addresses from issuer docs directly.
- Controls: freeze/wipe/pause/mint/upgrade reported; mint/redeem is
  partner/API-gated (KYC/KYB, whitelisting reported). Batin pool holding
  cNGN needs issuer awareness: a privacy pool is exactly the kind of holder
  a compliant issuer may question. **Partner-first**: talk to WrappedCBDC
  before mainnet cNGN pool; do not surprise the issuer.
- Redemption only to Nigerian bank accounts via partners: cash-out UX is
  partner-dependent; cap pool to redemption depth.
- Naira volatility is user-visible: cNGN balance is naira, not dollars;
  UI must not imply dollar stability.

## Roadmap order

1. Freeze: generalize asset naming (path 1), registry schema in SDK/app.
2. Base Sepolia USDC depth-27 pool (existing plan) + Robinhood testnet
   MockUSDG pool to prove asset-agnostic deploy path.
3. Capped Base USDC mainnet beta after ceremony/audit gates.
4. Robinhood USDG mainnet pool (audience expansion) after USDG checklist.
5. cNGN pool only after WrappedCBDC partner conversation + redemption test.
6. Swap-at-claim (quoted, explicit) after same-asset routes are boring.

No mainnet deploy is authorized by this document.
