import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBaseUnshield } from "../src/baseRelay.ts";

const RELAYER = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff";
function tx(over: Record<string, unknown> = {}): any {
  return {
    extAmount: -500000n, fee: 0n, publicAssetId: 2n,
    ext: { recipient: "0x1111111111111111111111111111111111111111", relayer: RELAYER },
    ...over,
  };
}
test("base relay sponsors only fee-0 USDC unshields naming the solver", () => {
  assert.doesNotThrow(() => checkBaseUnshield(tx(), RELAYER));
  assert.throws(() => checkBaseUnshield(tx({ extAmount: 0n }), RELAYER), /Only withdrawals/);
  assert.throws(() => checkBaseUnshield(tx({ extAmount: 5n }), RELAYER), /Only withdrawals/);
  assert.throws(() => checkBaseUnshield(tx({ publicAssetId: 1n }), RELAYER), /Only USDC/);
  assert.throws(() => checkBaseUnshield(tx({ fee: 1n }), RELAYER), /fee 0/);
  assert.throws(() => checkBaseUnshield(tx({ ext: { recipient: "0x0000000000000000000000000000000000000000", relayer: RELAYER } }), RELAYER), /non-zero/);
  assert.throws(() => checkBaseUnshield(tx({ ext: { recipient: "0x1111111111111111111111111111111111111111", relayer: "0x2222222222222222222222222222222222222222" } }), RELAYER), /different relayer/);
});
