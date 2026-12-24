import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BaseRelay, checkBaseSponsored, checkBaseUnshield, parseApproveDepositInput, checkGasDrip,
  ELYSIUM_CHAIN_ID, ELYSIUM_POOL, elysiumChain,
  ROBINHOOD_CHAIN_ID, ROBINHOOD_POOL, ROBINHOOD_MOCK_USDG, robinhoodChain,
} from "../src/baseRelay.ts";
import { SolverError } from "../src/errors.ts";
import type { ApproveOptions } from "../src/aspApprove.ts";
import type { Hex } from "viem";

const RELAYER = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff";
const ZERO = "0x0000000000000000000000000000000000000000";
const SOMEONE = "0x1111111111111111111111111111111111111111";
// Hardhat account #0 — a public test key, never use for real funds.
const TEST_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TEST_ADDR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const C0 = "0x" + "11".repeat(32);
const C1 = "0x" + "22".repeat(32);

function tx(over: Record<string, unknown> = {}): any {
  return {
    extAmount: -500000n, fee: 0n, publicAssetId: 2n,
    ext: { recipient: SOMEONE, relayer: RELAYER },
    ...over,
  };
}
function sendTx(over: Record<string, unknown> = {}): any {
  // SDK planPay/planClaim: extAmount 0 carries publicAssetId 0 (ASSET_NONE).
  return tx({ extAmount: 0n, publicAssetId: 0n, ext: { recipient: ZERO, relayer: RELAYER }, ...over });
}

test("relay sponsors unshields at the quoted network fee, capped per asset", () => {
  assert.doesNotThrow(() => checkBaseSponsored(tx(), RELAYER)); // fee 0 still fine
  assert.throws(() => checkBaseSponsored(tx({ publicAssetId: 1n }), RELAYER), /Only stablecoin/);
  assert.doesNotThrow(() => checkBaseSponsored(tx({ publicAssetId: 3n }), RELAYER)); // USDG
  assert.doesNotThrow(() => checkBaseSponsored(tx({ publicAssetId: 4n }), RELAYER)); // cNGN
  // Quoted network fee per asset is allowed; one unit above is refused.
  assert.doesNotThrow(() => checkBaseSponsored(tx({ fee: 50_000n }), RELAYER));
  assert.doesNotThrow(() => checkBaseSponsored(tx({ publicAssetId: 3n, fee: 50_000n }), RELAYER));
  assert.doesNotThrow(() => checkBaseSponsored(tx({ publicAssetId: 4n, fee: 75_000_000n }), RELAYER));
  for (const over of [{ fee: 50_001n }, { publicAssetId: 3n, fee: 50_001n }, { publicAssetId: 4n, fee: 75_000_001n }]) {
    assert.throws(
      () => checkBaseSponsored(tx(over), RELAYER),
      (e: any) => e instanceof SolverError && e.code === "FEE_TOO_HIGH" && e.httpStatus === 422,
    );
  }
  assert.throws(
    () => checkBaseSponsored(tx({ ext: { recipient: ZERO, relayer: RELAYER } }), RELAYER),
    /non-zero/,
  );
  assert.throws(
    () => checkBaseSponsored(tx({ ext: { recipient: "nope", relayer: RELAYER } }), RELAYER),
    /non-zero/,
  );
  assert.throws(
    () => checkBaseSponsored(tx({ ext: { recipient: SOMEONE, relayer: "0x2222222222222222222222222222222222222222" } }), RELAYER),
    /different relayer/,
  );
});

test("relay sponsors private sends: extAmount 0 with zero recipient", () => {
  assert.doesNotThrow(() => checkBaseSponsored(sendTx(), RELAYER));
  // A private send naming a public recipient would leak value out of the pool
  // shape the proof was checked for; reject anything but the zero address.
  assert.throws(
    () => checkBaseSponsored(sendTx({ ext: { recipient: SOMEONE, relayer: RELAYER } }), RELAYER),
    /zero address/,
  );
  assert.throws(
    () => checkBaseSponsored(sendTx({ ext: { recipient: "nope", relayer: RELAYER } }), RELAYER),
    /zero address/,
  );
  // Private sends must carry ASSET_NONE; fee/relayer rules as unshields.
  assert.throws(() => checkBaseSponsored(sendTx({ publicAssetId: 2n }), RELAYER), /publicAssetId 0/);
  assert.throws(() => checkBaseSponsored(sendTx({ publicAssetId: 1n }), RELAYER), /publicAssetId 0/);
  assert.throws(() => checkBaseSponsored(sendTx({ fee: 1n }), RELAYER), /fee 0/);
  assert.throws(
    () => checkBaseSponsored(sendTx({ ext: { recipient: ZERO, relayer: SOMEONE } }), RELAYER),
    /different relayer/,
  );
});

test("relay never sponsors shields", () => {
  for (const extAmount of [1n, 500000n]) {
    assert.throws(
      () => checkBaseSponsored(tx({ extAmount, ext: { recipient: ZERO, relayer: RELAYER } }), RELAYER),
      (e: any) => e instanceof SolverError && e.code === "SHIELD_NOT_SPONSORED" && e.httpStatus === 422,
    );
  }
});

test("checkBaseUnshield alias keeps working with the widened gate", () => {
  assert.equal(checkBaseUnshield, checkBaseSponsored);
  assert.doesNotThrow(() => checkBaseUnshield(tx(), RELAYER));
  assert.doesNotThrow(() => checkBaseUnshield(sendTx(), RELAYER));
});

test("parseApproveDepositInput validates id and commitments", () => {
  assert.deepEqual(parseApproveDepositInput("0", [C0, C1]), { id: 0n, c0: C0, c1: C1 });
  assert.deepEqual(parseApproveDepositInput("123", [C0.toUpperCase().replace("0X", "0x"), C1]).id, 123n);
  for (const badId of ["", "-1", "1.5", "0x10", "abc", 12, null, undefined]) {
    assert.throws(
      () => parseApproveDepositInput(badId, [C0, C1]),
      (e: any) => e instanceof SolverError && e.code === "BAD_DEPOSIT_ID" && e.httpStatus === 422,
      `id ${String(badId)}`,
    );
  }
  for (const bad of [[C0], [C0, C1, C0], [C0, "0x1234"], [C0, C1.slice(2)], "nope", null, [C0, 5]]) {
    assert.throws(
      () => parseApproveDepositInput("1", bad),
      (e: any) => e instanceof SolverError && e.code === "BAD_COMMITMENTS" && e.httpStatus === 422,
    );
  }
});

function relayWithApprove(approve: (opts: ApproveOptions) => Promise<Hex>, over = {}) {
  const calls: ApproveOptions[] = [];
  const relay = new BaseRelay({
    evmPrivateKey: TEST_KEY,
    // ASP approval tests pin the legacy generation; Base defaults to
    // gen-3 instant-shield (no ASP) since the 2026-12-21 redeploy.
    generation: 1,
    approveDeposits: async (opts) => { calls.push(opts); return approve(opts); },
    ...over,
  });
  return { relay, calls };
}

test("BaseRelay defaults: Base Sepolia gen-3 pool, instant shield, no ASP", async () => {
  const { relay, calls } = relayWithApprove(async () => ("0x" + "ab".repeat(32)) as Hex, { generation: undefined });
  const info = relay.info();
  assert.equal(info.relayer, TEST_ADDR);
  assert.equal(info.chainId, 84532);
  assert.equal(info.pool, "0xCbdDF68bb92B75e094533de26b0e287b9fB435BF");
  assert.equal(info.fee, "0");
  assert.deepEqual(info.fees, { send: "0", claim: "0", withdraw: { "2": "50000", "3": "50000", "4": "75000000" } });
  assert.deepEqual(info.minUnshieldFee, { "2": "50000", "3": "50000", "4": "75000000" });
  assert.deepEqual(info.sponsorBudget, { maxSponsoredPerDay: 200, maxGasDripsPerDay: 25 });
  assert.equal(info.publicAssetId, 2);
  assert.equal(info.testnetOnly, true);
  assert.deepEqual(info.capabilities, {
    privateSend: true, unshield: true, aspApprove: false, shield: false, depositGas: true,
  });
  // approveDeposit is an idempotent no-op on the instant-shield pool.
  assert.deepEqual(await relay.approveDeposit("7", [C0, C1]), { hash: null, alreadyApproved: true, id: "7", instantShield: true, aspRequired: false });
  assert.equal(calls.length, 0);
  assert.match(info.note, /private sends/);
  assert.match(info.note, /Shields are never sponsored/);
});

test("approveDeposit approves via the ASP helper with solver key + pool", async () => {
  const hash = ("0x" + "cd".repeat(32)) as Hex;
  const { relay, calls } = relayWithApprove(async () => hash);
  const result = await relay.approveDeposit("7", [C0, C1]);
  assert.deepEqual(result, { hash, alreadyApproved: false, id: "7" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pool, relay.pool);
  assert.equal(calls[0].chainId, 84532);
  assert.equal(calls[0].chain?.id, 84532);
  assert.deepEqual(calls[0].items, [{ id: 7n, c0: C0, c1: C1 }]);
  assert.equal(calls[0].privateKey, TEST_KEY);
});

test("approveDeposit is idempotent: already-approved is not an error", async () => {
  const { relay } = relayWithApprove(async () => {
    throw new Error("AlreadyApproved: deposit 7 is already approved");
  });
  assert.deepEqual(await relay.approveDeposit("7", [C0, C1]), {
    hash: null, alreadyApproved: true, id: "7",
  });
});

test("approveDeposit maps gate failures to 422 and RPC failures to 502", async () => {
  const notPending = relayWithApprove(async () => {
    throw new Error("NotPending: deposit 7 does not exist");
  }).relay;
  await assert.rejects(notPending.approveDeposit("7", [C0, C1]),
    (e: any) => e instanceof SolverError && e.code === "DEPOSIT_NOT_PENDING" && e.httpStatus === 422);

  const mismatch = relayWithApprove(async () => {
    throw new Error("CommitmentsMismatch: commitments do not match deposit 7");
  }).relay;
  await assert.rejects(mismatch.approveDeposit("7", [C0, C1]),
    (e: any) => e instanceof SolverError && e.code === "COMMITMENTS_MISMATCH" && e.httpStatus === 422);

  const rpcDown = relayWithApprove(async () => {
    throw new Error("refusing to approve: RPC is chain 1, not Base Sepolia (84532)");
  }).relay;
  await assert.rejects(rpcDown.approveDeposit("7", [C0, C1]),
    (e: any) => e instanceof SolverError && e.code === "ASP_APPROVE_FAILED" && e.httpStatus === 502);
});

test("approveDeposit validates before any RPC/approval call", async () => {
  const { relay, calls } = relayWithApprove(async () => ("0x" + "ab".repeat(32)) as Hex);
  await assert.rejects(relay.approveDeposit("x", [C0, C1]), /numeric string/);
  await assert.rejects(relay.approveDeposit("1", [C0]), /two 32-byte/);
  assert.equal(calls.length, 0);
});

test("Elysium instance: depth-27 pool, instant shield, legacy approve pinned to 99801", async () => {
  const hash = ("0x" + "ef".repeat(32)) as Hex;
  const { relay, calls } = relayWithApprove(async () => hash, {
    chain: elysiumChain, pool: ELYSIUM_POOL, label: "Elysium testnet", generation: 3,
  });
  const info = relay.info();
  assert.equal(info.chainId, ELYSIUM_CHAIN_ID);
  assert.equal(info.pool, "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e");
  assert.equal(info.label, "Elysium testnet");
  assert.equal(info.capabilities.privateSend, true);
  assert.equal(info.capabilities.aspApprove, false);
  assert.equal(info.instantShield, true);
  assert.deepEqual(await relay.approveDeposit("3", [C0, C1]), {
    hash: null, alreadyApproved: true, id: "3", instantShield: true, aspRequired: false,
  });
  assert.deepEqual(await relay.approveLegacyDeposit("3", [C0, C1]), {
    hash, alreadyApproved: false, id: "3",
  });
  assert.equal(calls[0].chainId, 99801);
  assert.equal(calls[0].pool, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca");
  assert.equal(calls[0].rpcUrl, "https://testnet-rpc.elysium.kinetiq.xyz");
});

test("checkGasDrip: gates on deposit, gas, cooldown, address", () => {
  const base = { address: SOMEONE, tokenBalance: 600_000n, nativeBalance: 0n, dripWei: 10n ** 15n, lastDripAt: undefined, now: 1_000_000 };
  assert.equal(checkGasDrip(base), SOMEONE);
  assert.throws(() => checkGasDrip({ ...base, address: "nope" }), /valid deposit address/);
  assert.throws(() => checkGasDrip({ ...base, tokenBalance: 499_999n }), /less than 0\.5 USDC/);
  assert.throws(() => checkGasDrip({ ...base, nativeBalance: 10n ** 15n }), /already has gas/);
  assert.throws(() => checkGasDrip({ ...base, lastDripAt: base.now - 1000 }), /already had sponsored/);
  assert.equal(checkGasDrip({ ...base, lastDripAt: base.now - 25 * 3600 * 1000 }), SOMEONE);
});

test("Robinhood instance: gen-3 MockUSDG pool, instant shield, approve reports no ASP", async () => {
  const { relay, calls } = relayWithApprove(async () => ("0x" + "ab".repeat(32)) as Hex, {
    chain: robinhoodChain, pool: ROBINHOOD_POOL, label: "Robinhood Chain testnet",
    generation: 3, token: ROBINHOOD_MOCK_USDG, publicAssetId: 3, assetLabel: "MockUSDG",
  });
  const info = relay.info();
  assert.equal(info.chainId, ROBINHOOD_CHAIN_ID);
  assert.equal(info.chainId, 46630);
  assert.equal(info.pool, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca");
  assert.equal(info.publicAssetId, 3);
  assert.equal(info.token, "0x6A57A748771f2d499E4B499B51075feB382218A2");
  assert.equal(info.generation, 3);
  assert.equal(info.instantShield, true);
  assert.deepEqual(info.capabilities, {
    privateSend: true, unshield: true, aspApprove: false, shield: false, depositGas: true,
  });
  assert.match(info.note, /MockUSDG withdrawals/);
  assert.match(info.note, /no ASP approval/);
  // Approve is an instant/no-ASP report, never an ASP call.
  assert.deepEqual(await relay.approveDeposit("7", [C0, C1]), {
    hash: null, alreadyApproved: true, id: "7", instantShield: true, aspRequired: false,
  });
  assert.equal(calls.length, 0);
  // Defaults alone (chain only) also resolve gen-3 / asset 3 / MockUSDG token.
  const bare = new BaseRelay({ evmPrivateKey: TEST_KEY, chain: robinhoodChain, pool: ROBINHOOD_POOL });
  assert.equal(bare.generation, 3);
  assert.equal(bare.info().publicAssetId, 3);
  assert.equal(bare.info().token, ROBINHOOD_MOCK_USDG);
  // Gas-drip gate names MockUSDG, not USDC.
  assert.throws(
    () => checkGasDrip({ address: SOMEONE, tokenBalance: 1n, nativeBalance: 0n, dripWei: 10n ** 15n, lastDripAt: undefined, now: 1, assetLabel: "MockUSDG" }),
    /less than 0\.5 MockUSDG/,
  );
});
