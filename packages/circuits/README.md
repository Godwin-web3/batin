# Batin circuits

Join-split circuit (circom 2.1.9, snarkjs 0.7.4). `build/` is the depth-27
mainnet candidate: 16,002 constraints, 12 public inputs (incl. `outputCount`
for variable insertion + emergency exit), dummy-only private spends banned.
Deployed testnet pools are depth 20 (12,606 constraints, 11 public inputs);
their artifacts live in `legacy-depth20/`. See
../../docs/depth27-antispam.md and
../../docs/emergency-exit-variable-insertion.md. **Single-party hackathon/testnet trusted setup — the setup
operator could forge proofs. Testnet only, unaudited.** A ceremony is a
mainnet gate. GPL-3.0 provisionally (circomlib).

The legacy circuit/zkey/VK verify on Sei, Base, Elysium (EVM Groth16
verifier) and Stellar (Soroban BN254 host functions) with no new setup. The
12-input candidate is EVM-only until the Stellar pool is redeployed.

```sh
npm ci && npm test   # uses committed zkey/wasm
```
