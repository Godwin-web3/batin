import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, getCreate2Address, keccak256, toFunctionSelector } from "viem";
import {
  ASSET_CNGN, ASSET_NONE, ASSET_SEI, ASSET_USDG, ASSET_USDC, BATIN_POOL_ABI, BATIN_POOL_ABI_V2, BATIN_POOL_ABI_V3,
  ESCROW_CREATION_CODE, ESCROW_CREATION_CODE_V2, ESCROW_CREATION_CODE_V2_LEGACY, ESCROW_SHIELD_ABI, ESCROW_SHIELD_ABI_V2,
  TAG_COMMITMENT, escrowCommitment, escrowCommitmentForAsset, escrowShieldAddress, escrowShieldAddressV2, escrowShieldAddressV2Legacy,
  maxSweepFee, shieldValue,
} from "../src/index.ts";
import { deriveKeys } from "../src/keys.ts";

const cfg = {
  factory: "0x" + "11".repeat(20),
  pool: "0x" + "22".repeat(20),
  usdc: "0x" + "33".repeat(20),
  poseidon5: "0x" + "44".repeat(20),
};
// Real keys: escrow derivation validates the address object (Dave #8), so
// dummy off-curve points are refused now.
const escrowKeys = deriveKeys(new Uint8Array(32).fill(3));
const ownerPub = escrowKeys.ownerPub;
const viewPub = escrowKeys.viewPub;
const otherViewPub = deriveKeys(new Uint8Array(32).fill(4)).viewPub;

test("escrow derivation matches CREATE2 over the pinned creation code", () => {
  // Independent recomputation (viem) of what EscrowShieldFactory.escrowAddress
  // does on-chain: initCode = creationCode ++ abi.encode(pool, usdc, poseidon5,
  // tagCommitment, ownerPub, viewX, viewY), salt = keccak256(abi.encode(ownerPub, viewX, viewY, slot)).
  for (const slot of [0n, 1n, 7n]) {
    const initCode = (ESCROW_CREATION_CODE +
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
        [cfg.pool as `0x${string}`, cfg.usdc as `0x${string}`, cfg.poseidon5 as `0x${string}`, TAG_COMMITMENT, ownerPub, viewPub[0], viewPub[1]],
      ).slice(2)) as `0x${string}`;
    const salt = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [ownerPub, viewPub[0], viewPub[1], slot]));
    const expected = getCreate2Address({ from: cfg.factory as `0x${string}`, salt, bytecode: initCode });
    assert.equal(escrowShieldAddress(cfg, ownerPub, viewPub, slot), expected.toLowerCase());
  }
});

test("escrow address binds view key and slot", () => {
  assert.notEqual(escrowShieldAddress(cfg, ownerPub, viewPub, 0n), escrowShieldAddress(cfg, ownerPub, viewPub, 1n));
  assert.notEqual(escrowShieldAddress(cfg, ownerPub, viewPub, 0n), escrowShieldAddress(cfg, ownerPub + 1n, viewPub, 0n));
  assert.notEqual(escrowShieldAddress(cfg, ownerPub, viewPub, 0n), escrowShieldAddress(cfg, ownerPub, otherViewPub, 0n));
  assert.equal(escrowShieldAddress(cfg, ownerPub, viewPub), escrowShieldAddress(cfg, ownerPub, viewPub, 0n));
  assert.throws(() => escrowShieldAddress(cfg, 0n, viewPub, 0n), RangeError);
});

test("pinned creation code carries the freeze surface (no refund/claimFee)", () => {
  assert.match(ESCROW_CREATION_CODE, /^0x(?:[0-9a-f]{2})+$/);
  for (const sig of [
    "availableBalance()", "escape(address,uint256,uint256,uint256)", "escapeNonce()",
  ]) {
    assert.ok(
      ESCROW_CREATION_CODE.includes(toFunctionSelector(sig).slice(2)),
      `creation code missing ${sig} selector -- stale ESCROW_CREATION_CODE?`,
    );
  }
});

test("shieldValue is the exact msg.value pool.shield demands", () => {
  const fee = 1_000_000_000_000n; // leafFeeWei, native wei
  assert.equal(shieldValue(ASSET_USDC, 100_000_000n, fee), fee); // amount via transferFrom
  assert.equal(shieldValue(ASSET_SEI, 5_000_000_000_000_000_000n, fee), 5_000_000_000_000_000_000n + fee);
  // Pools deployed with leafFeeWei = 0 (current testnet): old values still hold.
  assert.equal(shieldValue(ASSET_USDC, 100_000_000n, 0n), 0n);
  assert.equal(shieldValue(ASSET_SEI, 123n, 0n), 123n);
  // Multi-asset: USDG/cNGN shields pay the leaf fee only, like USDC.
  assert.equal(shieldValue(ASSET_USDG, 100_000_000n, fee), fee);
  assert.equal(shieldValue(ASSET_CNGN, 2_000_000_000_000n, fee), fee);
  assert.throws(() => shieldValue(ASSET_NONE, 1n, 0n), /stablecoin/);
  assert.throws(() => shieldValue(99n, 1n, 0n), /stablecoin/);
  assert.throws(() => shieldValue(ASSET_USDC, 0n, fee), /positive/);
  assert.throws(() => shieldValue(ASSET_USDC, 1n, -1n), /negative/);
});

const names = (abi: readonly unknown[]) =>
  new Set(abi.map((x) => (x as { name?: string }).name));

test("pool ABI V2 has backingTotal/BadLeafFee/emergencyExit; legacy does not gain them", () => {
  const v2 = names(BATIN_POOL_ABI_V2);
  for (const n of ["backingTotal", "BadLeafFee", "leafFeeWei", "emergencyExit", "Shielded"]) assert.ok(v2.has(n), n);
  assert.ok(!v2.has("depositState"), "instant shield: no pending deposit state");
  const legacy = names(BATIN_POOL_ABI);
  // Deployed depth-20 pools predate these views; the legacy ABI must not
  // pretend they exist there.
  assert.ok(!legacy.has("depositState"));
  assert.ok(!legacy.has("backingTotal"));
});

test("escrow ABI has instant sweep + signed escape, no refund/claimFee surface", () => {
  const esc = names(ESCROW_SHIELD_ABI);
  for (const n of ["availableBalance", "sweep", "escape", "escapeNonce"]) {
    assert.ok(esc.has(n), n);
  }
  for (const n of ["claimFee", "reservedFees", "REFUND_DELAY", "refund"]) {
    assert.ok(!esc.has(n), `${n} must not exist in the instant-shield generation`);
  }
  const sweep = ESCROW_SHIELD_ABI.find((x) => x.type === "function" && x.name === "sweep");
  assert.equal(sweep?.stateMutability, "payable"); // forwards leafFeeWei to pool.shield
});

test("per-asset escrow derivation matches CREATE2 over the V2 creation code", () => {
  const cfg2 = {
    factory: "0x" + "11".repeat(20),
    pool: "0x" + "22".repeat(20),
    assetId: 3n,
    token: "0x" + "33".repeat(20),
    maxFeeAbs: 1_000_000n,
    poseidon5: "0x" + "44".repeat(20),
  };
  for (const slot of [0n, 1n]) {
    const initCode = (ESCROW_CREATION_CODE_V2 +
      encodeAbiParameters(
        [{ type: "address" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
        [cfg2.pool as `0x${string}`, cfg2.assetId, cfg2.token as `0x${string}`, cfg2.maxFeeAbs, cfg2.poseidon5 as `0x${string}`, TAG_COMMITMENT, ownerPub, viewPub[0], viewPub[1]],
      ).slice(2)) as `0x${string}`;
    const salt = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [ownerPub, viewPub[0], viewPub[1], slot]));
    const expected = getCreate2Address({ from: cfg2.factory as `0x${string}`, salt, bytecode: initCode });
    assert.equal(escrowShieldAddressV2(cfg2, ownerPub, viewPub, slot), expected.toLowerCase());
  }
  // Same receiver, different asset -> different shield address.
  assert.notEqual(
    escrowShieldAddressV2(cfg2, ownerPub, viewPub, 0n),
    escrowShieldAddressV2({ ...cfg2, assetId: 4n, maxFeeAbs: 1500_000_000n }, ownerPub, viewPub, 0n),
  );
  assert.throws(() => escrowShieldAddressV2({ ...cfg2, assetId: 1n }, ownerPub, viewPub, 0n), RangeError);
  for (const sig of ["assetId()", "token()", "maxFeeAbs()", "availableBalance()", "escape(address,uint256,uint256,uint256)", "escapeOpen()"]) {
    assert.ok(ESCROW_CREATION_CODE_V2.includes(toFunctionSelector(sig).slice(2)), `V2 creation code missing ${sig}`);
  }
  assert.ok(names(ESCROW_SHIELD_ABI_V2).has("assetId"));
});

test("escrow commitment and sweep fee are per asset", () => {
  assert.equal(escrowCommitmentForAsset(2n, 100n, ownerPub, 999n), escrowCommitment(100n, ownerPub, 999n));
  assert.notEqual(escrowCommitmentForAsset(3n, 100n, ownerPub, 999n), escrowCommitment(100n, ownerPub, 999n));
  assert.equal(maxSweepFee(10_000_000n), 200_000n); // 2% binds
  assert.equal(maxSweepFee(1_000_000_000n), 1_000_000n); // dollar abs cap binds
  assert.equal(maxSweepFee(1_000_000_000n, 1500_000_000n), 20_000_000n); // cNGN cap: 2% binds
});

test("multi-asset pool ABI V3 carries the allowlist surface", () => {
  const v3 = names(BATIN_POOL_ABI_V3);
  for (const n of ["assetConfig", "assetToken", "assetIds", "assetCount", "backingTotal", "shield", "transact", "emergencyExit", "ASSET_USDG", "ASSET_CNGN"]) {
    assert.ok(v3.has(n), `V3 ABI missing ${n}`);
  }
  assert.ok(!v3.has("usdc") && !v3.has("poolCapUsdc"), "V3 must not carry USDC-only getters");
});

test("Dave #11: scanner recovers swept note from Swept data despite garbage ciphertext", async () => {
  const { deriveKeys } = await import("../src/keys.ts");
  const { scanEvents } = await import("../src/scan.ts");
  const { noteCommitment } = await import("../src/poseidon.ts");
  const keys = deriveKeys(new Uint8Array(32).fill(7));
  const note = { tokenId: 2n, amount: 9_900_000n, ownerPub: keys.ownerPub, blinding: 999n };
  const cm = noteCommitment(note);
  const garbage = new Uint8Array(113).fill(0xab);
  const base = {
    deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [{ cm, leafIndex: 0, enc: garbage }],
  };
  // Without Swept data the garbage ciphertext hides the note...
  assert.equal(scanEvents(base, keys, 84532n, cfg.pool).notes.length, 0);
  // ...with it, the note is recovered and spendable (commitment-verified).
  const ev = { ...base, escrowSweeps: [{ leafIndex: 0, assetId: 2n, amount: 9_900_000n, blinding: 999n }] };
  const r = scanEvents(ev, keys, 84532n, cfg.pool);
  assert.equal(r.notes.length, 1);
  assert.equal(r.balances["2"], 9_900_000n);
  // A forged sweep record (wrong blinding/amount) recovers nothing.
  const forged = { ...base, escrowSweeps: [{ leafIndex: 0, assetId: 2n, amount: 9_900_000n, blinding: 1000n }] };
  assert.equal(scanEvents(forged, keys, 84532n, cfg.pool).notes.length, 0);
});

test("legacy V2 derivation differs from current and keeps sweep selectors", () => {
  const cfg2 = {
    factory: "0x" + "11".repeat(20), pool: "0x" + "22".repeat(20), assetId: 2n,
    token: "0x" + "33".repeat(20), maxFeeAbs: 1_000_000n, poseidon5: "0x" + "44".repeat(20),
  };
  assert.notEqual(
    escrowShieldAddressV2Legacy(cfg2, ownerPub, viewPub, 0n),
    escrowShieldAddressV2(cfg2, ownerPub, viewPub, 0n),
  );
  for (const sig of ["assetId()", "availableBalance()"]) {
    assert.ok(ESCROW_CREATION_CODE_V2_LEGACY.includes(toFunctionSelector(sig).slice(2)), `legacy code missing ${sig}`);
  }
});
