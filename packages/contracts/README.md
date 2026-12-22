# Batin contracts (Foundry)

Testnet only, unaudited, single-party trusted setup. Not for real funds.

- `src/BatinPool.sol` — shielded pool: pending deposits, ASP approval,
  ragequit refund, private transfer/claim/unshield (join-split Poseidon tree;
  deployed testnet pools depth 20, mainnet candidate depth 27 + leaf fee +
  variable insertion/emergency exit via `outputCount`, see
  ../../docs/depth27-antispam.md and
  ../../docs/emergency-exit-variable-insertion.md). Deployed: Sei Atlantic-2, Base Sepolia, Elysium testnet
  (MockUSDC). Addresses + proof txs in `../../deployments/`.
- `src/CctpShieldWrapper.sol` — CCTP mint+shield into the Base pool.
  v2 `0x0a69AAEe3E0eB235188A549D8bd73AF793433879`, source-domain allowlist
  {Sei 16, Stellar 27} fixed at construction, no setter. v1 superseded.
- `script/` — deploy scripts per chain (chain-id guarded). Keys via env files
  outside the repo only.
- Stellar pool is Soroban (Rust), not here; see `deployments/stellar-testnet.json`.

- `src/Poseidon5Pin.sol` — bytecode + functional pin for the circomlib
  Poseidon5 escrow commitment hasher (runtime codehash `0xa8ed314c…`,
  creation sha256 `4e2f87a3…`, `poseidon([1,2,3,4,5])` vector), enforced
  in the `EscrowShieldFactory` constructor and the deploy scripts.
- `test/ForkBaseRobinhood.t.sol` — permanent Base (8453) / Robinhood
  (4663) mainnet fork tests for the DeployMainnet shape; skip gracefully
  without `BASE_RPC_URL` / `ROBINHOOD_RPC_URL`. Fork-local, no broadcast.

```sh
forge test
BASE_RPC_URL=... ROBINHOOD_RPC_URL=... forge test --match-contract ForkBaseRobinhood -vv
```
