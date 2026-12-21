# Batin circuits

Join-split circuit (circom 2.1.9, snarkjs 0.7.4). The depth-27 mainnet
candidate (15,997 constraints, 11 public inputs, dummy-only private spends
banned) is on the preview branch: its real wasm/zkey travel only as base64
text in `build/depth27-artifacts/` (manifest sha256 pins), while
`build/joinsplit_final.zkey` and `build/main_joinsplit_js/main_joinsplit.wasm`
are still the depth-20 artifacts beside the depth-27
`build/verification_key.json`. Do not trust `build/` by filename. Deployed
testnet pools are depth 20 (12,606 constraints); their artifacts live in
`legacy-depth20/`. See ../../docs/depth27-antispam.md and
../../docs/mainnet-freeze-checklist.md. **Single-party hackathon/testnet trusted setup — the setup
operator could forge proofs. Testnet only, unaudited.** A ceremony is a
mainnet gate. GPL-3.0 provisionally (circomlib).

The same circuit/zkey/VK verify on Sei, Base, Elysium (EVM Groth16 verifier)
and Stellar (Soroban BN254 host functions) with no new setup.

```sh
npm ci && npm test   # uses committed zkey/wasm
```
