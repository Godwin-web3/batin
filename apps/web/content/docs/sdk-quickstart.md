---
title: SDK quickstart
group: Build
order: 40
description: Make a wallet, deposit, pay by link and claim from TypeScript.
---

`@batin/sdk` is the TypeScript library the app is built on. It lives in `packages/sdk` and isn't published to npm yet. It's written as native TypeScript (`.ts` imports) and runs directly on Node 22.18 or later.

> The SDK deliberately does **not** bundle a prover. `snarkjs` is GPL-3.0; you pass in a function with the same shape as `snarkjs.groth16.fullProve`. See [Licences](/docs/licences).

## Set up

```ts
import * as snarkjs from "snarkjs";
import {
  BatinWallet, deriveKeys, generateSeed, publicClient, relayerSubmitter,
  callArgs, encodeAddress, BATIN_POOL_ABI, DEPLOYMENT,
} from "@batin/sdk";

const WASM = "joinsplit.wasm", ZKEY = "joinsplit_final.zkey"; // from packages/circuits/build
const prover = (input: Record<string, unknown>) => snarkjs.groth16.fullProve(input, WASM, ZKEY);

const seed = generateSeed();                       // 32 random bytes: keep it secret
const wallet = new BatinWallet(deriveKeys(seed), { client: publicClient(), prover });
console.log(encodeAddress(wallet.address));        // batin1…
```

## Deposit

A deposit is proved locally and sent by the depositor, who owns the refund.

```ts
const tx = await wallet.shield(1n, 10n ** 17n);    // 0.1 SEI, tokenId 1
const hash = await walletClient.writeContract({
  address: DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "shield",
  args: callArgs(tx), value: tx.extAmount,         // value only for SEI; approve USDC first
});
```

The deposit is now pending. On testnet, ask the approval service to admit it:

```ts
await fetch("https://batin.vercel.app/api/asp/v1/approve", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: depositId.toString(), commitments: [c0, c1] }), // from DepositPending
});
```

## Pay by link and claim

```ts
const RELAYER_BASE = "https://batin.vercel.app/api/relay";
const info = await (await fetch(`${RELAYER_BASE}/v1/info`)).json();
const submit = relayerSubmitter(RELAYER_BASE);

await wallet.sync();
const { url, tx: pay } = await wallet.createPaymentLink(1n, 5n * 10n ** 16n, info.relayer, "https://batin.vercel.app");
await submit(pay);                                  // share `url` through the share sheet

const bob = new BatinWallet(deriveKeys(generateSeed()), { client: publicClient(), prover });
const result = await bob.claim(url, submit, info.relayer);
// { status: "claimed" | "already-claimed" | "not-found" | "wrong-network" }
```

## Withdraw

```ts
await bob.sync();
const out = await bob.unshield(1n, 4n * 10n ** 16n, "0xRecipient…", 10n ** 16n, info.relayer);
await submit(out);
```

## Scan from scratch

```ts
const restored = new BatinWallet(deriveKeys(seed), { client: publicClient(), prover });
const state = await restored.sync();               // full view-key scan of pool events
state.balances;                                    // { "1": bigint, "2": bigint }
```

The public RPC caps `eth_getLogs` at 2,000 blocks, so a full scan walks the chain from the deploy block in chunks. The app keeps an incremental cache; a hosted indexer is an open item.
