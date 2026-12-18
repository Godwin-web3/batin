import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeEventTopics, encodeAbiParameters, parseAbi, type Hex } from "viem";
import { depositIdFromLogs } from "./deposit-log.ts";

const ABI = parseAbi([
  "event DepositPending(uint256 indexed id, address indexed depositor, uint256 amount)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const A = "0x00000000000000000000000000000000000000a1" as Hex;
const B = "0x00000000000000000000000000000000000000b2" as Hex;

function pending(id: bigint, amount = 5n) {
  return {
    topics: encodeEventTopics({ abi: ABI, eventName: "DepositPending", args: { id, depositor: A } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }], [amount]),
  };
}
function transfer(value = 7n) {
  return {
    topics: encodeEventTopics({ abi: ABI, eventName: "Transfer", args: { from: A, to: B } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  };
}

test("finds the deposit id among other logs", () => {
  assert.equal(depositIdFromLogs([transfer(), pending(42n), transfer(9n)], ABI), 42n);
});
test("returns -1n when no DepositPending log is present", () => {
  assert.equal(depositIdFromLogs([transfer()], ABI), -1n);
  assert.equal(depositIdFromLogs([], ABI), -1n);
});
test("skips logs that do not decode instead of throwing", () => {
  const junk = { topics: ["0x" + "11".repeat(32)] as Hex[], data: "0x" as Hex };
  assert.equal(depositIdFromLogs([junk, pending(3n)], ABI), 3n);
});
test("id 0 is a valid id, distinct from not-found", () => {
  assert.equal(depositIdFromLogs([pending(0n)], ABI), 0n);
});
