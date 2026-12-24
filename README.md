# Batin

**Money moves publicly. Batin gives it a private destination.**

Batin (Arabic *bātin*, "the hidden, inner side") is a private payment and
settlement layer for people, businesses, and applications. Send normal.
Receive private. Claim anywhere.

Live app: **https://batin.online**

Shielded pools are live on seven testnets: Sei, Base, Stellar, Elysium, BNB,
Celo and Robinhood. Shield addresses are live on Sei, Base, Stellar, Elysium,
BNB and Robinhood (successor per-asset factories); on Celo they stay paused
until its pool is redeployed — old escrow addresses can be drained before a
payment becomes private, so they are no longer published or shared and must
not be reused. Payment requests and claim links can be
paid by a non-user from a public wallet, and the receiver chooses the chain
to claim on. Businesses get a till/POS, hosted checkout, payment requests,
payroll and payslips. Developers get a checkout SDK. Keys are self-custodied
behind a passkey, with no seed phrase to write down.

> **Testnet only. Not audited. Not for real funds.** Every pool below is a
> testnet deployment. The Groth16 verifier comes from a single-party
> hackathon/testnet trusted setup whose operator could forge proofs. Mainnet is
> gated on an audit, a proper trusted-setup ceremony, stable solver hosting, and
> legal/compliance review. On testnet a Batin-operated watcher sweeps
> shield-address arrivals and a solver carries cross-chain legs; both can
> delay or refuse a step and are not trustless. Sei, Base, Stellar and Celo
> use testnet USDC; Elysium and BNB use MockUSDC; Robinhood uses MockUSDG, a
> test token. Batin is stablecoin-first: native tokens such as SEI are gas
> only, never a user-facing balance. See
> [docs/architecture.md](docs/architecture.md) for trust and privacy limits.

Sei, Base Sepolia, Elysium, BNB and Robinhood Chain testnet run depth-27
multi-asset instant-shield pools (Base/Robinhood 2026-12-21;
Sei/Elysium/BNB redeployed 2026-12-24): deposits join at once, with no
approval service (ASP). Celo and Stellar remain depth 20 with ASP-approved
deposits; Celo's redeploy is pending testnet gas. Notes in a superseded
depth-20 pool do not move by themselves — each old pool is its own frozen
anonymity set, and balances stay exitable in the app (Settings →
Emergency exit → "Old pool"). No Batin token has launched.

Spec: [`spec/Spec-v2.1.md`](spec/Spec-v2.1.md). Build log: [`CHANGELOG.md`](CHANGELOG.md).

## Chains (testnet, live)

| Chain | Pool | Assets | Send | Claim into | Cross-chain |
|---|---|---|---|---|---|
| Sei Atlantic-2 (1328) | `0x5c21f349Ce0C2e3156aAc55a094B84789d46F673` (depth 27, no ASP; old depth-20 pool `0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D` exit-only) | USDC (SEI gas only) | yes | private / public | origin for solver + CCTP routes |
| Base Sepolia (84532) | `0xCbdDF68bb92B75e094533de26b0e287b9fB435BF` (depth 27; old depth-20 pool `0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27` rescue only) | USDC, MockUSDG (test token; ETH gas only) | yes | private / public | CCTP in from Sei + Stellar (new wrapper) |
| Elysium testnet (99801) | `0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e` (depth 27, no ASP; old pool exit-only) | MockUSDC (HYPE gas only) | yes | private | solver relay |
| Stellar testnet | `CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5` | USDC (XLM for fees) | yes | private | CCTP in from Sei; out to Base private |
| BNB Chain testnet (97) | `0xd8048a234ad66586c70Fd71dCAe04049217e2330` (depth 27, no ASP; old pool exit-only) | MockUSDC (tBNB gas only) | yes | private / public | solver relay (no CCTP) |
| Celo Sepolia (11142220) | `0x4451f9364AC7CF3f4a1791b6C613F471A969AB45` | USDC (real testnet, counted in total; CELO gas only) | yes | private (solver inventory) | solver inventory from Circle faucet; no CCTP route verified |
| Robinhood Chain testnet (46630) | `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca` (depth 27, no ASP) | MockUSDG (test token; ETH gas only) | yes | private / public | no cross-chain route yet |

Each pool is a separate anonymity set. Deployment records with proof txs:
[`deployments/`](deployments/) (`atlantic-2.json`, `base-sepolia.json`,
`elysium-testnet.json`, `stellar-testnet.json`, `bnb-testnet.json`,
`celo-sepolia.json`, `robinhood-testnet.json`).

Production web app: https://batin.online — six pools today (Robinhood is on
this branch, preview pending), payment requests,
claim links, QR cash, passkey backup. Shield addresses live on Sei/Base/Stellar/Elysium/BNB/Robinhood, paused on Celo pending its new pool (see
below). Testnet only.

## What works today (proven live on testnet)

- **Shield address (paused on EVM chains)**: the old escrow addresses on
  Sei, Base, Elysium, BNB and Celo are vulnerable to a sweep/refund fee
  drain, so the app no longer shows, copies, or shares them; do not send to
  a saved/shared old address and tell old payers to stop. Fresh/rotated old
  addresses carry the same code and are equally unsafe. Use the backup
  address (app open), a payment request, or a `batin1` address until fixed
  factories are deployed, then rotate by sharing the new address. Stellar's
  operator-swept shield address still shields plain USDC automatically,
  receiver offline. Arrival amount public; balance private after shielding.
  See `docs/escrow-drain-audit-fix.md`.
- **Payment requests**: guest QR/link with no wallet first; payer pays
  privately from Batin or connects a normal wallet and pays public USDC that
  shields straight to the receiver. WalletConnect deferred (late roadmap);
  injected wallets today.
- **Claim links + QR cash + recourse**: receiver chooses landing chain,
  sender take-back until claimed, bearer-cash warnings.
- **Address validation**: wrong-format/bad-checksum/truncated addresses
  blocked before sending on every chain (EVM address in a Stellar field
  included).
- **Activity**: unified, encrypted cross-device sync, deposits backfilled
  on sync including shield-address arrivals credited while away.

- **Business tools**: private payroll with payslips, phone point of sale,
  hosted checkout + SDK embed, payment requests.
- **Shield / private transfer / claim link / unshield** across the seven
  testnet pools in the table above, each a separate anonymity set. Deposits
  shield instantly on Base and Robinhood (depth 27, no ASP); the other five
  pools are depth 20 and ASP-approved.
- **Cross-chain public payout** (solver): claim a Sei note into a one-time solver
  address, get public USDC on Base Sepolia. Fee max(0.5%, 0.10 USDC).
  First live: 5 USDC → 4.90 USDC, payout tx
  `0xfbac299d87d4483b61695762379ea1f21b1965d503a175700964e1150967ff8d`.
- **Private Base claiming via CCTP**: Sei note → unshield → CCTP burn → Circle
  forwarding → mint+shield into the Base pool atomically via `CctpShieldWrapper`.
  Receiver needs no Base wallet. Proven: 3 USDC → 2.94276 private, fee 0.05717.
- **Private Stellar claiming via CCTP**: Sei → Stellar pool, fee 0, proven
  0.5 USDC through the app solver route. Stellar → Base private also proven
  through wrapper v2 (multi-source allowlist {Sei 16, Stellar 27}, no setter).
- **Send from every chain**: direct shield, private sends, claim links
  funded from Sei, Base, Stellar, Elysium, BNB, Celo or Robinhood balances.
- **Passkey cloud backup**: seed sealed by passkey PRF, only the encrypted blob
  uploaded; file restore kept. See [docs/passkey-cloud-backup.md](docs/passkey-cloud-backup.md).
- **Fast quotes**: private-Base quotes ~2–3s through the preview proxy (was 51s;
  incremental chunked watcher scans + cached Circle fee).
- **Stellar event archive**: pool events archived with Poseidon root integrity
  checks, because Stellar RPC retention is ~7 days.
  See [docs/stellar-event-archive.md](docs/stellar-event-archive.md).

No Batin token has launched. Anything trading under the name is not Batin.

## Layout

| Path | What |
|---|---|
| `spec/` | Foundation spec v2.1 |
| `docs/` | Architecture/trust model, passkey backup, Stellar event archive |
| `deployments/` | Testnet addresses, deploy + proof txs per chain |
| `apps/web/` | Next.js web app (wallet, claim, solver proxy, passkey backup API) |
| `packages/sdk/` | TypeScript SDK: Poseidon, tree, join-split witnesses, note encryption, keys/backup, links, scanner, `BatinWallet`, Stellar wallet, solver client |
| `packages/contracts/` | Foundry: `BatinPool.sol`, `CctpShieldWrapper.sol`, Merkle tree, PoseidonT3, Groth16 verifier |
| `packages/circuits/` | Join-split circuit (circom 2.1.9, snarkjs 0.7.4), single-party testnet setup |
| `packages/solver/` | Cross-chain solver: public payout, CCTP routes, per-chain relays and shield-address sweeping ([README](packages/solver/README.md)) |
| `packages/relayer/` | Testnet relayer/sponsor + ASP auto-approver ([README](packages/relayer/README.md)) |
| `packages/e2e/` | Live testnet proof scripts (smoke, private-base-claim, stellar-wiring, qr-cash) |
| `packages/mcp/` | MCP package ([README](packages/mcp/README.md)) |
| `test-vectors/` | Shared vectors (generated by SDK, consumed by Foundry) |

## Run the checks

```sh
cd packages/sdk && npm ci && npm test && npm run typecheck
cd ../solver && npm ci && npm test && npm run typecheck
cd ../circuits && npm ci && npm test
cd ../contracts && forge test
cd ../relayer && npm ci && npm test
```

Requires Node ≥ 22.18 and Foundry. Clone with `--recurse-submodules` for forge-std.
Live e2e scripts are in `packages/e2e/scripts/`; keys come from env files outside
the repo, never from the command line or git.

## Roadmap / gates

- Next: attacker audit fixes, depth-27 redeploys for the remaining five
  testnet pools + exit UI, ceremony and
  focused audit, then a capped invite-only mainnet private beta phased
  1–2 chains first (Base, then Sei), expanding chain by chain. Stable
  solver hosting before mainnet (today: VM + tunnel rotating ~35–40 min
  with short safe gaps, manual redeploy).
- Hackathons: BNB Chain Privacy (to 15 Jan 2027), Elysium Precompiles (~2 weeks),
  Codegeist 2026 (Disclosure Desk candidate, due 22 Dec 2026).
- Mainnet gates: **NO-GO today.** Audit, trusted-setup ceremony, screening
  at the edges (no ASP on the depth-27 pools; Stellar pool roles are
  immutable today), rent keeper, solver
  inventory/ledger reconciliation, legal review. The binary go/no-go list is
  [docs/mainnet-freeze-checklist.md](docs/mainnet-freeze-checklist.md), with
  [docs/threat-model.md](docs/threat-model.md),
  [docs/trusted-setup-ceremony-plan.md](docs/trusted-setup-ceremony-plan.md) and
  [docs/audit-scope.md](docs/audit-scope.md). No audit or ceremony has started.
  Stablecoin-agnostic (USDC default; USDG/cNGN possible, one shared
  multi-asset pool per chain — docs/stablecoin-agnostic.md); Relay-first hybrid routing planned for cross-chain arrival,
  with CCTP where native settlement matters.

## Licence

`packages/sdk` is Apache-2.0. The circuits and the snarkjs verifier are GPL-3.0.
The rest of the repository is not yet licensed (all rights reserved).
Third-party code keeps its own licence. See spec section 14.

## Name

The project was called "Sei Private Pay" until 18 Nov 2026, and the repo was
renamed from `sei-private-pay`. Protocol domain-separation labels keep their
original `sei-private-pay/v1/…` strings on purpose (Spec v2.1 §3.3).
