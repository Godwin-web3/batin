# Batin circuits

Join-split circuit (circom 2.1.9, snarkjs 0.7.4), 12,606 constraints,
11 public inputs. **Single-party hackathon/testnet trusted setup — the setup
operator could forge proofs. Testnet only, unaudited.** A ceremony is a
mainnet gate. GPL-3.0 provisionally (circomlib).

The same circuit/zkey/VK verify on Sei, Base, Elysium (EVM Groth16 verifier)
and Stellar (Soroban BN254 host functions) with no new setup.

```sh
npm ci && npm test   # uses committed zkey/wasm
```
