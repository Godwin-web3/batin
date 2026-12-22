# Shared multi-asset pool per chain

Decision (Godwin, 2026-12-21): Batin is stablecoin-agnostic and each chain
gets ONE shared multi-asset shielded pool (Railgun / Privacy Pools v2 style),
not one pool per asset. This supersedes the pool-per-asset recommendation in
`docs/stablecoin-agnostic.md`. Implemented on `feat/multi-asset-pool`.

## Asset ids

Semantic, shared across chains so notes, claim links and SDK config mean the
same thing everywhere:

| id | asset | decimals | notes |
|----|-------|----------|-------|
| 0 | none (private transfer sentinel) | – | `publicAssetId = 0` hides the asset |
| 1 | native gas asset | 18 | testnet convenience; NOT allowlisted on mainnet beta pools |
| 2 | USDC | 6 | Base / Sei (Circle) |
| 3 | USDG | 6 | Robinhood Chain (Paxos) |
| 4 | cNGN | 6 | partner-first; not deployed until issuer talk |

Only 6-decimal stablecoins may be allowlisted. No arbitrary ERC-20s:
fee-on-transfer, rebasing and callback tokens break backing accounting. The
constructor enforces `decimals() == 6`, token code exists, one token per id,
one id per token, per-asset caps/min sane. Shield additionally checks the
received balance delta equals the shielded amount.

## Why no circuit change

The join-split circuit was already multi-asset (built for native + USDC):

- One private witness `tokenId` feeds all four note commitments:
  `cm = Poseidon(TAG_COMMITMENT, tokenId, amount, ownerPub, blinding)`.
  A USDC leaf cannot be spent under `tokenId = 3` (recomputed commitment
  matches no leaf), and mixed-asset inputs are impossible.
- Conservation `sumIns + extAmount = sumOuts + fee` is therefore same-asset
  only. No proof can turn a USDC note into a USDG/cNGN note.
- Boundary rule: `publicAssetId = 0 ⇒ extAmount = fee = 0`;
  `publicAssetId ≠ 0 ⇒ tokenId = publicAssetId`. The asset is revealed only
  when value crosses the pool edge (shield/unshield/exit/relayer fee).
- Chain and pool are public inputs set by the contract from
  `block.chainid` / `address(this)`, never calldata, so proofs cannot replay
  across pools or chains. The asset id only needs to be unambiguous inside
  one pool; the constructor allowlist binds id → token forever.
- Dummy (zero-amount) inputs/outputs contribute no value; the dummy-only
  private-spend ban plus conservation mean junk `tokenId` values (999, huge
  field elements) can never gain backing: a note of asset X can only be
  created by shielding X, spending an X note, or unshield change in X
  (genesis induction), and the contract allowlists every boundary id.

Deliberately NOT added: a hard `{1,2,3,4}` circuit check (a future id 5
would force a new circuit + ceremony, destroying verifier reuse across pool
generations) and a token-address hash in the commitment (breaks the id
abstraction across chains; immutable constructor mapping + pool/chain binding
already cover it). A `tokenId < 256` range check is hygiene only; add it
before circuit freeze only if the circuit auditor asks.

**Ceremony impact: none.** Asset ids, allowlist, token addresses and caps are
not in the statement. One Phase 2 / verifier serves every depth-27 pool,
including successor generations that add an asset id ≤ 255. (The circuit
is 16,002 constraints / 12 public inputs including `outputCount`; recount
at freeze — do not carry old numbers into the transcript.)

Ciphertext and claim-link formats already carry `tokenId` in one byte, so
ids 3/4 need no format change. Scanner balances bucket per tokenId; a
mislabelled ciphertext fails the commitment recompute-and-match.

## Contract shape

`BatinPool.Params { verifier, levels, assets[], leafFeeWei, depositsCloseAt,
securityNotice }` where each `AssetConfig { assetId, token, maxDeposit,
poolCap, minDeposit }` is written once in the constructor. There is no
setter and no admin key: **adding an asset to a deployed pool is impossible.**
Adding cNGN to a chain later means a successor pool generation and migration
(emergency exit + re-shield; old pool stays exitable forever, deposit sunset
closes the old pool to new shields). Decide each chain's asset set before
deploying its generation.

Per asset: `backingTotal[assetId]` (internal accounting; caps measure this,
not raw balance, so donations/leaf fees cannot consume headroom),
`maxDeposit`, `poolCap`, `minDeposit` (dust control in that asset's units —
e.g. cNGN min in naira). Relayer/sweeper fees are denominated in the asset
being unshielded/swept. Events index `assetId`.

Escrow shield addresses are per asset: one `EscrowShieldFactory` per
allowlisted asset, binding `(pool, assetId, token, maxFeeAbs)`; the sweep
commitment check binds the asset id, and escape opens when deposits sunset
or that asset's cap is full. A receiver has one shield address per asset per
chain; clients must label them and never reuse an address across assets.
Wrong-token sends to an escrow are not rescuable.

CCTP wrapper stays USDC-only by nature (CCTP mints USDC, asset id 2).
ShieldVault remains do-not-deploy-mainnet; EscrowShield replaces it.

## Risks that remain (accepted, bounded)

- **Issuer freeze/pause**: Circle/Paxos/WrappedCBDC can freeze their token at
  the pool; that asset's notes cannot unshield until the issuer relents.
  Other assets in the same tree keep working (private transfers make no
  token call). Per-asset caps bound the trapped value. Emergency exit cannot
  override a token contract. Disclose plainly; per-asset incident playbook.
- **Shared blast radius**: one pool/circuit bug affects every asset in that
  generation. Mitigated by audit + ceremony + caps, not by fragmentation.
- **Shared tree capacity**: one asset's dust fills everyone's tree. Leaf fee
  + per-asset min deposit price it; emergency exit is the lock-in backstop.
- **Boundary leakage**: shield/unshield reveal asset + amount + timing.
  Private transfers hide the asset, but a rare asset (early cNGN) still has a
  small effective anonymity set at the edges. UI must warn per asset and
  never fold cNGN into a dollar total; unknown ids display as unknown.
- **Cross-asset movement is a swap, not a claim**: shield USDC → unshield →
  swap/bridge → re-shield USDG, with explicit quote/rate/fee confirmation.
  Never silent conversion inside the private balance, never silent rerouting
  to a public address. Claim links encode asset + chain.

## Deploy shapes

- Base mainnet beta: USDC (2) only, capped, sunset. cNGN (4) joins only via
  a later generation after the WrappedCBDC partner talk — or is included at
  generation-1 deploy if that talk and token verification finish first.
- Sei mainnet: USDC (2).
- Robinhood mainnet: USDG (3). Verify the Paxos token against Paxos docs +
  Robinhood token page before broadcast; impostor USDG and an OFT wrapper
  exist. `DeployMainnet.s.sol` asserts symbol/decimals on-chain.
- Testnets: Base Sepolia native+USDC+MockUSDG (proves the shared tree),
  Robinhood testnet native+MockUSDG. Mock tokens are testnet-only, no value.

## Client registry rule

The contract does not enforce symbol identity. Deploy scripts assert the
token at each id, and clients must verify `assetToken(id)` against their
pinned per-chain registry before labelling a balance "USDC"/"USDG"/"cNGN".
A pool that registered a scam token as id 2 must never render as USDC.

The web registry is `CHAIN_ASSETS` in `apps/web/lib/config.ts`. It lists
only assets a deployed pool actually holds (symbol, pinned token,
decimals, mock flag, auto-shield floor, and the fixed per-asset escrow
factory when one exists). Home/Send/Add/Withdraw/Exit/Claim, the
shield-address watcher and the status page all read it; an asset joins
the UI by registry entry after its pool is deployed and its token
verified, never before. cNGN is naira and never enters a dollar total;
mock balances never do either.
