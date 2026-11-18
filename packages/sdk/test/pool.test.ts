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

test("the shared pool has two assets, and the relayer is the hosted one", async () => {
  const w = new BatinWallet(keys, { client, prover });
  await assert.rejects(() => w.shield(3n, 1n), /SEI \(1\) and USDC \(2\)/);
  assert.equal(RELAYER_URL, "https://batin.vercel.app/api/relay");
  assert.equal(typeof batinSubmitter(), "function");
});
