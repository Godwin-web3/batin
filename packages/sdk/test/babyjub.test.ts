import { test } from "node:test";
import assert from "node:assert/strict";
import { addPoint, mulPointEscalar } from "@zk-kit/baby-jubjub";
import { B8, add, mul } from "../src/babyjub.ts";
import { scanEvents, type PoolEvents } from "../src/scan.ts";
import { deriveKeys } from "../src/keys.ts";

test("extended-coordinate mul/add match @zk-kit affine arithmetic", () => {
  for (const k of [0n, 1n, 2n, 3n, 123456789n, (1n << 250n) + 12345n]) {
    assert.deepEqual(mul(B8, k), mulPointEscalar(B8, k) as [bigint, bigint]);
  }
  const P = mul(B8, 999n), Q = mul(B8, 12345n);
  assert.deepEqual(add(P, Q), addPoint(P, Q) as [bigint, bigint]);
});

test("scan memo: repeat scan trial-decrypts nothing new", () => {
  const keys = deriveKeys(new Uint8Array(32).fill(9));
  const enc = new Uint8Array(113); enc[0] = 1;
  const ev: PoolEvents = {
    deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [{ cm: 12345n, leafIndex: 0, enc }],
  };
  const first = scanEvents(ev, keys, 1328n, "0x0000000000000000000000000000000000000001");
  const second = scanEvents(ev, keys, 1328n, "0x0000000000000000000000000000000000000001");
  assert.equal(first.scanned, 1);
  assert.equal(second.scanned, 0);
});
