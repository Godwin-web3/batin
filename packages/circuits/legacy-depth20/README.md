# Legacy testnet pool circuit (depth 20)

Proving files for the legacy depth-20 testnet pools (Sei Atlantic-2,
Stellar, Elysium, BNB, Celo Sepolia; Dec 2026). Depth 20, 11 public
inputs, no dummy-only-spend ban.

Current depth-27 pools (Base Sepolia, Robinhood testnet) use the real
binaries in `packages/circuits/build/` (JoinSplit(27) + dummy-only ban).
Hashes for both sets are in `packages/circuits/artifact-manifest.json`
and pinned in `apps/web/scripts/prepare-assets.mjs`. Do not delete:
notes in depth-20 pools can only be spent with these artifacts.

Testnet only. Single-party setup. NOT FOR PRODUCTION.
