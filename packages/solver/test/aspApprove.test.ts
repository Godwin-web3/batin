import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approveDeposits, baseSepoliaChain, checkApproval, commitmentsHash, DepositState,
  type DepositRecord,
} from "../src/aspApprove.ts";
import type { Hex } from "viem";

const C0 = ("0x" + "11".repeat(32)) as Hex;
const C1 = ("0x" + "22".repeat(32)) as Hex;
const DEPOSITOR = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff" as Hex;

function deposit(state: number, hash: Hex = commitmentsHash(C0, C1)): DepositRecord {
  return { commitmentsHash: hash, depositor: DEPOSITOR, assetId: 2, state, amount: 1_000_000n };
}

test("commitmentsHash is keccak256(abi.encode(c0, c1)), order-sensitive", () => {
  assert.match(commitmentsHash(C0, C1), /^0x[0-9a-f]{64}$/);
  assert.notEqual(commitmentsHash(C0, C1), commitmentsHash(C1, C0));
  assert.equal(commitmentsHash(C0, C1), commitmentsHash(C0, C1));
});

test("pending deposit with matching commitments passes", () => {
  assert.deepEqual(checkApproval(deposit(DepositState.Pending), { id: 0n, c0: C0, c1: C1 }), { ok: true });
});

test("already-approved deposit is reported, not re-approved", () => {
  const r = checkApproval(deposit(DepositState.Approved), { id: 3n, c0: C0, c1: C1 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "AlreadyApproved");
});

test("refunded and nonexistent deposits are NotPending", () => {
  for (const state of [DepositState.Refunded, DepositState.None]) {
    const r = checkApproval(deposit(state), { id: 1n, c0: C0, c1: C1 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, "NotPending");
  }
});

test("wrong commitments are rejected before any tx is sent", () => {
  const wrong = ("0x" + "33".repeat(32)) as Hex;
  const r = checkApproval(deposit(DepositState.Pending), { id: 0n, c0: wrong, c1: C1 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "CommitmentsMismatch");
  // Swapped order must also fail: the pool hashes (c0, c1) in leaf order.
  const swapped = checkApproval(deposit(DepositState.Pending), { id: 0n, c0: C1, c1: C0 });
  assert.equal(swapped.ok, false);
});

test("approveDeposits rejects a chain/chainId mismatch before any RPC", async () => {
  await assert.rejects(
    approveDeposits({
      pool: DEPOSITOR,
      // Hardhat account #0 — a public test key, never use for real funds.
      privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
      items: [{ id: 0n, c0: C0, c1: C1 }],
      chain: baseSepoliaChain,
      chainId: 99801,
      rpcUrl: "http://127.0.0.1:9/unused",
    }),
    /chainId 99801 does not match chain 84532/,
  );
  await assert.rejects(
    approveDeposits({
      pool: DEPOSITOR,
      privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
      items: [],
    }),
    /nothing to approve/,
  );
});
