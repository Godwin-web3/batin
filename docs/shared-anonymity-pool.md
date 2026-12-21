# Shared anonymity pool — design (not built)

Status: design only, 2026-12-18. Testnet today: five separate pools
(Sei, Base Sepolia, Stellar, Elysium, BSC testnet), each its own note
tree and nullifier set. This doc is the mainnet direction Godwin approved
designing while optional rotating shield addresses shipped. (EVM shield
addresses are currently paused: the old escrows are drain-vulnerable and
no longer published — docs/escrow-drain-audit-fix.md.)

## Why

Privacy strength is mostly anonymity-set size. Five pools fragment users:
a deposit on a quiet chain and a unique-amount exit minutes later are easy
to correlate. One shared set means every Batin payment hides among every
other, whichever chain money entered or leaves on.

## Shape

- **One logical note tree + one nullifier set.** A note is a note; spending
  it anywhere reveals the same nullifier, so double-spend across chains is
  impossible by construction, not by reconciliation.
- **Per-chain vaults hold backing.** Each chain's vault contract holds the
  USDC deposited there. A note created from a Base deposit can be claimed
  to Sei only if the Sei vault has (or is rebalanced to have) backing.
- **Backing invariant, always:** sum of unspent note value ≤ sum of vault
  balances, and per-chain: exits on chain C ≤ deposits on C + net
  rebalanced into C. The invariant is checkable from public data
  (vault balances + tree/nullifier roots) without seeing who owns what.
- **Accounting keeps chain volumes separate.** Deposits, exits, fees and
  rebalances are public per chain even though owners are private — Batin
  can still say how much routed on each chain.
- **Rebalancing** uses CCTP where available (Sei/Base/Stellar), solver
  inventory as the fast path, canonical bridges as the slow backstop.
  Rebalance moves backing, never user notes.

## Hard parts (why this is design-first)

1. **Cross-chain root/nullifier agreement.** Every chain must agree on the
   current tree root and spent set before honoring a spend, or a note
   spent on Sei could be spent again on Base during the propagation gap.
   Options: a canonical chain anchors roots/nullifiers and others verify
   light-client/attestation proofs of it; or spends carry a proof against
   a root that is final on the anchor chain, with a challenge window.
   Finality differs per chain (Sei fast, Stellar ledger close, EVM L2
   sequencer vs L1 finality) — the slowest finality gates safe exit size.
2. **Replay protection.** Nullifier domain must bind chain-of-exit and
   vault so a proof for one exit cannot be replayed on another chain;
   ext-data hash already binds recipient/amount — extend it to chain id
   and vault address in the circuit's public inputs.
3. **Backing shortfall UX.** If everyone exits on one chain, that vault
   drains first. Exits must queue, split, or route to a funded chain —
   receiver-choice claiming already gives the user that choice; the app
   must say plainly when a chain is waiting on rebalance, never fail
   silently or pay from another user's backing.
4. **ASP/compliance across chains.** Approval stamps must be valid
   pool-wide; a deposit approved on entry chain is spendable everywhere,
   and revocation policy must propagate with the root updates.
5. **Upgrade/migration.** Existing per-chain notes cannot be merged
   trustlessly after the fact. Migration = users spend old-pool notes into
   the shared pool (a private transfer to self), old pools wind down.
   Mainnet should launch shared from day one on fewer chains rather than
   migrate later.

## Mainnet sequencing

1. Launch on **fewer chains with a bigger set** (e.g. Base + Sei) instead
   of five thin pools. Add chains only when volume keeps the set deep.
2. Audit + trusted-setup ceremony cover the shared circuit and the
   root-anchoring contracts as one system.
3. Bonded sweepers/solvers replace operator trust for shield sweeps and
   rebalancing; immutable forwarders lock sweep destination to the
   receiver commitment.
4. Rotating shield addresses (testnet, optional; EVM paused until fixed
   factories deploy) and privacy
   meter (warn on unique-amount fast exits, offer split/delay) sit on top.

## Risks

- One bug affects all chains (today a pool bug is contained per chain).
- Anchor-chain or attestation compromise = forged roots = mint. This is
  the highest-value target and needs the deepest audit.
- Liquidity fragmentation moves from anonymity to backing: privacy is
  shared, cash on a specific chain is not infinite.
- Regulatory: pool-wide ASP and selective disclosure must be designed in,
  never "untraceable" positioning.
