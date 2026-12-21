# Batin circuits

Join-split circuit (circom 2.1.9, snarkjs 0.7.4). The depth-27 mainnet
candidate has 16,002 constraints and 12 public inputs (including
`outputCount` for variable insertion + emergency exit); dummy-only private
spends are banned. Its real wasm/zkey travel for now as base64 text in
`build/depth27-artifacts/` (manifest sha256 pins), approved by Godwin for
main on 2026-12-21; replace them with real binaries later. Deployed testnet
pools are depth 20 (12,606 constraints, 11 public inputs); their artifacts
live in `legacy-depth20/`. See ../../docs/depth27-antispam.md,
../../docs/emergency-exit-variable-insertion.md and
../../docs/mainnet-freeze-checklist.md. **Single-party hackathon/testnet trusted setup — the setup
operator could forge proofs. Testnet only, unaudited.** A ceremony is a
mainnet gate. GPL-3.0 provisionally (circomlib).

The legacy circuit/zkey/VK verify on Sei, Base, Elysium (EVM Groth16
verifier) and Stellar (Soroban BN254 host functions) with no new setup. The
12-input candidate is EVM-only until the Stellar pool is redeployed.

```sh
npm ci && npm test   # uses committed zkey/wasm
```
