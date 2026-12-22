# Batin circuits

Join-split circuit (circom 2.1.9, snarkjs 0.7.4). The depth-27 mainnet
candidate has 16,006 constraints and 12 public inputs (including
`outputCount` for variable insertion + emergency exit); dummy-only private
spends are banned, and shields are dummy-only (`extAmount > 0` must not
also burn a real note — shield callers account only for `extAmount`). Its
real wasm/zkey are committed as binaries in `build/` (wasm 3,203,865 B
sha256 `7c26260c…`, zkey 10,590,769 B sha256 `150be03d…`;
`build/verification_key.json` is the matching 12-input key). Deployed
testnet pools are depth 20 (12,606 constraints, 11 public inputs); their
artifacts live in `legacy-depth20/` (`main_joinsplit.wasm` sha256
`e6b020ae…`, `joinsplit_final.zkey` sha256 `a1a6e0bc…`). Never mix the two
sets: `build/` is depth 27 only, `legacy-depth20/` is depth 20 only. See ../../docs/depth27-antispam.md,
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
