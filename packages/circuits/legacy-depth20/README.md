# Deployed testnet pool circuit (depth 20)

Proving files for the six deployed testnet pools (Sei Atlantic-2, Base
Sepolia, Stellar, Elysium, BNB, Celo Sepolia; Dec 2026). Depth 20,
11 public inputs, no dummy-only-spend ban.

The depth-27 mainnet candidate (JoinSplit(27) + dummy-only ban) travels on
the preview branch only as base64 text in
`packages/circuits/build/depth27-artifacts/`; the binaries in
`packages/circuits/build/` are still depth 20. The web build must keep serving these
legacy files to the live testnet app until new depth-27 pools are deployed
and clients cut over per pool. Do not delete: notes in depth-20 pools can
only be spent with these artifacts.

Testnet only. Single-party setup. NOT FOR PRODUCTION.
