// Duke B-04 + smaller notes: paged sync above 100k events, archive depth,
// solver payout evidence. Testnet only, unaudited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, parseAbiItem } from "viem";
import { deriveKeys, encodeAddress } from "../src/keys.ts";
import { assertPoolEventsBounded, leavesOfEvents, poolEventPages, scanEvents, type PoolEvents } from "../src/scan.ts";
import { PoolEventCache } from "../src/cache.ts";
import { DEPLOYMENT } from "../src/chain.ts";
import { fullTreeRoot } from "../src/merkle.ts";
import { SolverClient, verifySolverPayoutEvidence, type SolverQuote } from "../src/solver.ts";

const bigEvents = (n: number): PoolEvents => ({
  deposits: [], approved: [], refunded: [], nullifiers: [],
  commitments: Array.from({ length: n }, (_, i) => ({ cm: BigInt(i + 1), leafIndex: i, enc: new Uint8Array(0) })),
});

test("B-04: >100k validated events scan/leaves/pages; one untrusted page still capped", () => {
  const ev = bigEvents(100_001);
  assert.equal(leavesOfEvents(ev).length, 100_001);
  const keys = deriveKeys(new Uint8Array(32).fill(3));
  assert.equal(scanEvents(ev, keys, 84532n, DEPLOYMENT.pool).leaves.length, 100_001);
  const pages = poolEventPages(ev);
  assert.equal(pages.length, 2);
  for (const page of pages) assertPoolEventsBounded(page, { untrustedPage: true });
  assert.throws(() => assertPoolEventsBounded(ev, { untrustedPage: true }), /event page too large/);
  // Sparse poisoned leaf cannot force allocation / fake contiguity.
  const sparse: PoolEvents = { deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [{ cm: 5n, leafIndex: 50_000_000, enc: new Uint8Array(0) }] };
  assert.throws(() => leavesOfEvents(sparse), /missing leaf 0/);
});

test("B-04: cache update merges RPC pages above 100k total", async () => {
  const cache = new PoolEventCache(DEPLOYMENT.pool, 0n);
  const client: any = {
    getBlockNumber: async () => 2n,
    getLogs: async ({ fromBlock }: any) => {
      const start = Number(fromBlock) * 60_000;
      return Array.from({ length: 60_000 }, (_, i) => ({
        eventName: "NewCommitment", blockNumber: fromBlock,
        args: { commitment: BigInt(start + i + 1), leafIndex: BigInt(start + i), encryptedOutput: "0x" },
      }));
    },
  };
  const ev = await cache.update(client, 0n, 0n, 1n);
  assert.equal(ev.commitments.length, 180_000);
});

test("smaller: loadArchive validates depth-27 root when depth passed", async () => {
  const archive = { v: 1, pool: DEPLOYMENT.pool.toLowerCase(), to: 500, logs: [
    { k: "10:0", b: 10, i: 0, e: "NewCommitment", a: { commitment: "5", leafIndex: "0", encryptedOutput: "0x0102" }, tx: "0x" + "a".repeat(64) },
  ] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: true, text: async () => JSON.stringify(archive) })) as any;
  try {
    const root27 = fullTreeRoot([5n], 27);
    const client: any = { readContract: async ({ args }: any) =>
      BigInt(args[0]) === root27 };
    const ok = await PoolEventCache.loadArchive(client, "https://example.invalid/a", DEPLOYMENT.pool, 27);
    assert.equal(ok?.events.commitments.length, 1);
    assert.equal(await PoolEventCache.loadArchive(client, "https://example.invalid/a", DEPLOYMENT.pool, 20), null);
  } finally { globalThis.fetch = realFetch; }
});

const DEST = "0x" + "22".repeat(20);
const TOKEN = "0x" + "33".repeat(20);
const solverKeys = deriveKeys(new Uint8Array(32).fill(8));
const paidQuote = (): SolverQuote => ({
  id: "q_1", status: "paid", assetId: 2n, mode: "public", chainId: 84532,
  destinationAddress: DEST, destinationBatinAddress: null, cctp: null, stellar: null,
  elysium: null, bnb: null, celo: null, payoutAmount7: null, commitment0: null,
  trustDisclosure: null, amount: 10_000_000n, fee: 100_000n, payoutAmount: 9_900_000n,
  batinAddress: encodeAddress({ ownerPub: solverKeys.ownerPub, viewPub: solverKeys.viewPub }),
  expiresAt: new Date(Date.now() + 60_000).toISOString(), createdAt: "",
  payoutTxHash: "0x" + "ab".repeat(32), explorerUrl: null, payoutEvidenceVerified: false, raw: {},
} as SolverQuote);

function transferReceipt(to: string, value: bigint) {
  const abi = [parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)")];
  return { status: "success", logs: [{
    address: TOKEN,
    topics: encodeEventTopics({ abi, eventName: "Transfer", args: { from: ("0x" + "11".repeat(20)) as `0x${string}`, to: to as `0x${string}` } }),
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  }] };
}

test("smaller: payout evidence verifies matching transfer, rejects wrong destination/amount", async () => {
  const q = paidQuote();
  const good: any = { getTransactionReceipt: async () => transferReceipt(DEST, 9_900_000n) };
  assert.equal((await verifySolverPayoutEvidence(q, { client: good, tokenAddress: TOKEN })).verified, true);
  const wrong: any = { getTransactionReceipt: async () => transferReceipt("0x" + "44".repeat(20), 9_900_000n) };
  assert.equal((await verifySolverPayoutEvidence(q, { client: wrong, tokenAddress: TOKEN })).verified, false);
  const short: any = { getTransactionReceipt: async () => transferReceipt(DEST, 1n) };
  assert.equal((await verifySolverPayoutEvidence(q, { client: short, tokenAddress: TOKEN })).verified, false);
});

test("smaller: pollQuote paid fails closed when payout evidence unverified", async () => {
  const q = paidQuote();
  const body = { ...q, amount: "10000000", fee: "100000", payoutAmount: "9900000", assetId: 2 };
  const client = new SolverClient("https://solver.example", {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ quote: body }) }),
  });
  let updates = 0;
  await assert.rejects(
    client.pollQuote(q.id, { accepted: { ...q, status: "quoted" }, verifyPayout: async () => false, onUpdate: () => updates++ }),
    (e: any) => e.code === "payout_evidence_unverified",
  );
  assert.equal(updates, 0);
  const final = await client.pollQuote(q.id, {
    accepted: { ...q, status: "quoted" }, verifyPayout: async () => true, onUpdate: () => updates++,
  });
  assert.equal(final.payoutEvidenceVerified, true);
  assert.equal(updates, 1);
});
