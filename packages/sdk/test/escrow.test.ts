import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, getCreate2Address, keccak256, toFunctionSelector } from "viem";
import {
  ASSET_NONE, ASSET_SEI, ASSET_USDC, BATIN_POOL_ABI, BATIN_POOL_ABI_V2,
  ESCROW_CREATION_CODE, ESCROW_REFUND_DELAY_SECONDS, ESCROW_SHIELD_ABI,
  TAG_COMMITMENT, escrowShieldAddress, shieldValue,
} from "../src/index.ts";

const cfg = {
  factory: "0x" + "11".repeat(20),
  pool: "0x" + "22".repeat(20),
  usdc: "0x" + "33".repeat(20),
  poseidon5: "0x" + "44".repeat(20),
};
const ownerPub = 123456789n;

test("escrow derivation matches CREATE2 over the pinned creation code", () => {
  // Independent recomputation (viem) of what EscrowShieldFactory.escrowAddress
  // does on-chain: initCode = creationCode ++ abi.encode(pool, usdc, poseidon5,
  // tagCommitment, ownerPub), salt = keccak256(abi.encode(ownerPub, slot)).
  for (const slot of [0n, 1n, 7n]) {
    const initCode = (ESCROW_CREATION_CODE +
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }],
        [cfg.pool as `0x${string}`, cfg.usdc as `0x${string}`, cfg.poseidon5 as `0x${string}`, TAG_COMMITMENT, ownerPub],
      ).slice(2)) as `0x${string}`;
    const salt = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [ownerPub, slot]));
    const expected = getCreate2Address({ from: cfg.factory as `0x${string}`, salt, bytecode: initCode });
    assert.equal(escrowShieldAddress(cfg, ownerPub, slot), expected.toLowerCase());
  }
});

test("escrow address is pinned to the post-fix creation code (known answer)", () => {
  // Changing ESCROW_CREATION_CODE must break this loudly: every standing
  // shield address moves, and old-code addresses keep the vulnerable escrow.
  assert.equal(escrowShieldAddress(cfg, ownerPub, 0n), "0xe3d85a9d7a07b94a3f15e1601a547b8834f4cd81");
  assert.equal(escrowShieldAddress(cfg, ownerPub, 1n), "0x59940e24da2fc9fefa9ab6f6ba7a92fa0c6b3258");
  assert.notEqual(escrowShieldAddress(cfg, ownerPub + 1n, 0n), escrowShieldAddress(cfg, ownerPub, 0n));
  assert.equal(escrowShieldAddress(cfg, ownerPub), escrowShieldAddress(cfg, ownerPub, 0n));
});

test("pinned creation code carries the fee-drain-fix surface", () => {
  assert.match(ESCROW_CREATION_CODE, /^0x(?:[0-9a-f]{2})+$/);
  for (const sig of [
    "claimFee(uint256)", "reservedFees()", "availableBalance()",
    "REFUND_DELAY()", "refund(uint256)",
  ]) {
    assert.ok(
      ESCROW_CREATION_CODE.includes(toFunctionSelector(sig).slice(2)),
      `creation code missing ${sig} selector -- stale ESCROW_CREATION_CODE?`,
    );
  }
  assert.equal(ESCROW_REFUND_DELAY_SECONDS, 7n * 24n * 60n * 60n);
});

test("shieldValue is the exact msg.value pool.shield demands", () => {
  const fee = 1_000_000_000_000n; // leafFeeWei, native wei
  assert.equal(shieldValue(ASSET_USDC, 100_000_000n, fee), fee); // amount via transferFrom
  assert.equal(shieldValue(ASSET_SEI, 5_000_000_000_000_000_000n, fee), 5_000_000_000_000_000_000n + fee);
  // Pools deployed with leafFeeWei = 0 (current testnet): old values still hold.
  assert.equal(shieldValue(ASSET_USDC, 100_000_000n, 0n), 0n);
  assert.equal(shieldValue(ASSET_SEI, 123n, 0n), 123n);
  assert.throws(() => shieldValue(ASSET_NONE, 1n, 0n), /SEI \(1\) or USDC \(2\)/);
  assert.throws(() => shieldValue(3n, 1n, 0n), /SEI \(1\) or USDC \(2\)/);
  assert.throws(() => shieldValue(ASSET_USDC, 0n, fee), /positive/);
  assert.throws(() => shieldValue(ASSET_USDC, 1n, -1n), /negative/);
});

const names = (abi: readonly unknown[]) =>
  new Set(abi.map((x) => (x as { name?: string }).name));

test("pool ABI V2 has depositState/backingTotal/BadLeafFee; legacy does not gain them", () => {
  const v2 = names(BATIN_POOL_ABI_V2);
  for (const n of ["depositState", "backingTotal", "BadLeafFee", "leafFeeWei"]) assert.ok(v2.has(n), n);
  const legacy = names(BATIN_POOL_ABI);
  // Deployed depth-20 pools predate these views; the legacy ABI must not
  // pretend they exist there.
  assert.ok(!legacy.has("depositState"));
  assert.ok(!legacy.has("backingTotal"));
});

test("escrow ABI has claimFee/reserved/available/refund-delay and payable sweep", () => {
  const esc = names(ESCROW_SHIELD_ABI);
  for (const n of ["claimFee", "reservedFees", "availableBalance", "REFUND_DELAY", "refund", "sweep", "sweeps"]) {
    assert.ok(esc.has(n), n);
  }
  const sweep = ESCROW_SHIELD_ABI.find((x) => x.type === "function" && x.name === "sweep");
  assert.equal(sweep?.stateMutability, "payable"); // forwards leafFeeWei to pool.shield
});
