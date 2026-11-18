# @batin/sdk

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

Node 22.18 or later. The entry is TypeScript source (`exports` → `src/index.ts`).

**Not on npm.** The package is `UNLICENSED` (all rights reserved) until the owner chooses a licence. Its own dependencies are MIT, and it does not contain the GPL prover or the circuit, so the SDK itself does not have to be GPL. The circuits and the Solidity verifier are a separate decision.
