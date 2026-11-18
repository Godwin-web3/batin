# batin-sdk

> **Testnet only. Not audited. Do not use with real funds.** Sei Atlantic-2 (chain 1328) only; the pool contract says `TESTNET ONLY - NOT FOR PRODUCTION`.

```sh
npm install batin-sdk
```

TypeScript client for the one Batin pool on Sei Atlantic-2 (chain 1328).

| | |
|---|---|
| Pool | `0x5cCd205EED235d74f31A3c350Ece94AF11E07E72` |
| USDC | `0x4fCF1784B31630811181f670Aea7A7bEF803eaED` |
| Relayer | `https://batin.vercel.app/api/relay` (`RELAYER_URL`, then `/v1`) |
| Assets | `1n` SEI, `2n` USDC |

Testnet only. Not audited. Not for real funds.

Another project uses this package against that pool. It does not deploy its own. A second pool is a separate anonymity set; `BatinWallet` refuses one unless a local test passes `allowOtherPool`.

The seed stays in the caller's process. This package has no account server and no hosted key.

The circuit does not prove the note ciphertext. `buildTx` runs the sender self-check before anything is proved or sent. Build payments through `BatinWallet`, not a witness of your own.

The prover is injected. `snarkjs` is GPL-3.0 and is not a dependency. Pass a function with the same shape as `snarkjs.groth16.fullProve`.

Deposits are public and are sent by the depositor, not the relayer. Private transfers, claims, and withdrawals go through `batinSubmitter()`.

Node 22.18 or later, ES modules. Ships compiled JavaScript with type declarations.

Proving files for the pool's circuit: `https://batin.vercel.app/circuit/joinsplit-841ccf89f1fb.wasm` and `https://batin.vercel.app/circuit/joinsplit-6138886f088c.zkey` (verification key: `/circuit/verification_key.json`). Docs: https://batin.vercel.app/docs

Apache-2.0. See [LICENSE](LICENSE). The circuits and the snarkjs verifier are GPL-3.0 and are not part of this package. The rest of the Batin repository is not covered by this licence.
