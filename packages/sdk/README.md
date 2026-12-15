# batin-sdk

> **Testnet only. Not audited. Do not use with real funds.** Sei Atlantic-2 (chain 1328) is the published pool; this repo's SDK also carries Base Sepolia and Stellar testnet support (preview). Pool contracts say `TESTNET ONLY - NOT FOR PRODUCTION`.

```sh
npm install batin-sdk
```

TypeScript client for Batin pools. Published package targets Sei Atlantic-2 (chain 1328); repo source adds Base/Stellar wallets and the solver client.

| | |
|---|---|
| Pool | `0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D` (deploy block 286080094; from 0.2.1. 0.2.0 targets the retired pool `0x5cCd205EED235d74f31A3c350Ece94AF11E07E72`) |
| USDC | `0x4fCF1784B31630811181f670Aea7A7bEF803eaED` |
| Relayer | `https://batin.online/api/relay` (`RELAYER_URL`, then `/v1`) |
| Assets | `1n` SEI, `2n` USDC |

Testnet only. Not audited. Not for real funds.

Another project uses this package against that pool. It does not deploy its own. A second pool is a separate anonymity set; `BatinWallet` refuses one unless a local test passes `allowOtherPool`.

The seed stays in the caller's process. This package has no account server and no hosted key.

The circuit does not prove the note ciphertext. `buildTx` runs the sender self-check before anything is proved or sent. Build payments through `BatinWallet`, not a witness of your own.

The prover is injected. `snarkjs` is GPL-3.0 and is not a dependency. Pass a function with the same shape as `snarkjs.groth16.fullProve`.

Deposits are public and are sent by the depositor, not the relayer. Private transfers, claims, and withdrawals go through `batinSubmitter()`.

Node 22.18 or later, ES modules. Ships compiled JavaScript with type declarations.

Proving files for the pool's circuit: `https://batin.online/circuit/joinsplit-e6b020ae70bc.wasm` and `https://batin.online/circuit/joinsplit-a1a6e0bc0bea.zkey` (verification key: `/circuit/verification_key.json`). Docs: https://batin.online/docs

Apache-2.0. See [LICENSE](LICENSE). The circuits and the snarkjs verifier are GPL-3.0 and are not part of this package. The rest of the Batin repository is not covered by this licence.

## New in 0.2.1

Points at the new Atlantic-2 pool `0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D` (from block 286080094). The circuit dropped `aspRoot` and now has 11 public inputs; use the new proving files above. Notes in the retired pool did not move: use 0.2.0 to withdraw them.

## New in 0.2.0

- **Event archive.** Public Sei RPC nodes keep only a few days of logs. `BatinWallet.sync()` now starts from the Batin event archive (`ARCHIVE_URL`) and keeps it only if its leaves hash to a root the pool knows. Pass `cache: new PoolEventCache()` (or `PoolEventCache.fromJSON(saved)`) on a server so each sync reads only new blocks.
- **Invoices.** `invoiceLabel({ ref, due })` writes `INV-0042 · due 2026-12-01` into an ordinary v1 request label, and `parseInvoiceLabel` reads it back. `invoiceKeys(seed, ref)` gives an invoice its own receiving address, so a backend knows which invoice a payment settles.
- **Disclosure for accountants.** `buildDisclosure` exports the openings of the notes you received in a date range. `verifyDisclosure` checks each one against the chain. The file holds no spend key and no view key. It can't prove that nothing was left out.
- **Pay per call (x402 style).** `paymentRequired`, `payRequirements`, `settlePayment`: the buyer funds a one-time claim link and sends it in the `X-PAYMENT` header; the seller claims it before serving and learns only its price.

## Stellar testnet pool (`src/stellar/*`)

Testnet only, unaudited. `BatinStellarWallet` is the Stellar counterpart of
`BatinWallet`: same 32-byte seed, same keys, same `batin1...` address, same
note format and circuit — a separate pool/anonymity set on Stellar testnet
(`CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5`, deploy ledger
6265134). Assets: `1n` XLM SAC, `2n` USDC SAC, both **7-decimal** units
(EVM USDC notes are 6-decimal; amounts are pool-native, never mixed).
`resolveStellarConfig` refuses a non-testnet passphrase; there is no mainnet
config.

```ts
import { BatinStellarWallet, STELLAR_ASSET_USDC, parseStellarUsdc, parseAnyLink } from "batin-sdk";

const wallet = new BatinStellarWallet(seed, {
  prover,                 // injected Groth16 prover, like the EVM SDK
  signer: stellarKeypair, // submits Soroban txs, pays XLM fees
  aspPoster,              // optional: auto-approve shields (MVP operator)
});
wallet.address;                                   // same batin1... as EVM
await wallet.sync();                              // getEvents -> scan -> balances
wallet.balance(STELLAR_ASSET_USDC);               // bigint, 7-dec units
await wallet.shield(STELLAR_ASSET_USDC, parseStellarUsdc("0.15"));
const { url } = await wallet.createClaimLink(STELLAR_ASSET_USDC, amount); // s1 link
await wallet.claim(url);   // {status:"claimed"|"already-claimed"|"not-found"|"wrong-network"}
await wallet.transfer(STELLAR_ASSET_USDC, amount, "batin1...");
await wallet.unshield(STELLAR_ASSET_USDC, amount, "G...");
parseAnyLink(url);         // {kind:"stellar", link} | {kind:"evm", link} — route, never guess
```

Claim links use the `s1` fragment variant
(`https://batin.online/c#s1.stellar-testnet.<pool C...>.<base64url(payload)>`)
with the same 45-byte payload and secret derivation as EVM `v1` links; the
fragment is the bearer secret. Lower layers are exported under the `stellar`
namespace (`stellar.fetchStellarPoolEvents`, `stellar.scanStellarEvents`,
`stellar.planStellarPay`, `stellar.StellarPoolClient`, …). The solver client
also speaks private-Stellar quotes: `SolverClient.createPrivateStellarQuote`
+ `claimLinkPrivateStellarViaSolver` (see `packages/solver`).

Honest limits: Soroban RPC keeps ~7 days of events — once the deploy ledger
ages out, `sync()` throws `EventRetentionError` instead of returning a
partial balance (an event archive/indexer is needed for production). Shields
are PENDING until ASP approval. No relayer/sponsor service yet: the signer
pays XLM fees and is visible as tx source; a fee-in-asset relayer must
currently be the tx source. XLM (asset 1) is wired but not live-tested
(USDC only). At most two input notes per tx (circuit).
