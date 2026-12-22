import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSeed, deriveKeys, BatinWallet, DEPLOYMENT, RELAYER_URL, batinSubmitter } from "../src/index.ts";
import type { PublicClient } from "viem";

const client = {} as PublicClient;
const prover = async () => { throw new Error("not used"); };
const keys = deriveKeys(generateSeed());

test("a wallet joins the shared pool, and only that pool", () => {
  const w = new BatinWallet(keys, { client, prover });
  assert.equal(w.pool.toLowerCase(), DEPLOYMENT.pool.toLowerCase());
  assert.equal(w.chainId, 1328n);
  assert.throws(
    () => new BatinWallet(keys, { client, prover, pool: ("0x" + "11".repeat(20)) as `0x${string}` }),
    /separate anonymity set/,
  );
  const local = new BatinWallet(keys, { client, prover, pool: ("0x" + "11".repeat(20)) as `0x${string}`, allowOtherPool: true });
  assert.equal(local.pool, "0x" + "11".repeat(20));
});

test("registry assets pass the client gate, junk ids do not; relayer is hosted", async () => {
  const w = new BatinWallet(keys, { client, prover });
  // USDG (3) is a registry asset now: it gets past assertAsset and fails
  // later (sync stub), while a junk id is rejected up front. Whether a
  // given pool allowlists 3 is enforced on-chain (BadAsset).
  await assert.rejects(() => w.shield(3n, 1n), /getBlockNumber/);
  await assert.rejects(() => w.shield(99n, 1n), /native \(1\), USDC \(2\), USDG \(3\) or cNGN \(4\)/);
  assert.equal(RELAYER_URL, "https://batin.online/api/relay");
  assert.equal(typeof batinSubmitter(), "function");
});
