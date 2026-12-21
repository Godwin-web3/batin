// Emergency exit + variable insertion (outputCount): planner policy, witness
// shapes, legacy mode, and submit routing. Circuit/contract enforcement is
// covered in packages/circuits/test and packages/contracts/test.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASSET_USDC, buildJoinSplit, buildTx, callArgs, deriveKeys, dummyInput, generateSeed,
  newLink, noteCommitment, nullifier, ownerPub, planClaim, planExit, planPay, planShield,
  planUnshield, poolAbiFor, poolFunctionName, provedTxFromJSON, provedTxToJSON,
  BATIN_POOL_ABI, BATIN_POOL_ABI_V2, ZERO_ADDRESS,
  type OwnedNote, type ProvedTx,
} from "../src/index.ts";

const me = deriveKeys(generateSeed());
const bob = deriveKeys(generateSeed());
const RECIPIENT = "0x00000000000000000000000000000000000beef1";
const RELAYER = "0x000000000000000000000000000000000000fee5";
const POOL = "0x00000000000000000000000000000000ba710001";

function owned(amount: bigint, leafIndex: number, tokenId = ASSET_USDC): OwnedNote {
  const note = { tokenId, amount, ownerPub: me.ownerPub, blinding: BigInt(1000 + leafIndex) };
  const cm = noteCommitment(note);
  return {
    note, spendKey: me.spendKey, leafIndex, commitment: cm,
    nullifier: nullifier(cm, BigInt(leafIndex), me.spendKey), spent: false, kind: "note",
  };
}
const VAR = { variableOutputs: true } as const;
const VAR_NOPAD = { variableOutputs: true, padOutputs: false } as const;

test("planner policy: shield 1, exact pay pads by default, claim pads, unshield change 1 / exact 0", () => {
  const notes = [owned(10_000_000n, 0)];
  assert.equal(planShield(me, ASSET_USDC, 5n, VAR).outputCount, 1);
  assert.equal(planShield(me, ASSET_USDC, 5n).outputCount, undefined, "legacy default");
  const to = { kind: "address", address: { ownerPub: bob.ownerPub, viewPub: bob.viewPub } } as const;
  assert.equal(planPay(me, notes, ASSET_USDC, 4_000_000n, to, ZERO_ADDRESS, VAR).outputCount, 2, "change exists");
  assert.equal(planPay(me, notes, ASSET_USDC, 10_000_000n, to, ZERO_ADDRESS, VAR).outputCount, 2, "exact pay pads");
  assert.equal(planPay(me, notes, ASSET_USDC, 10_000_000n, to, ZERO_ADDRESS, VAR_NOPAD).outputCount, 1, "exact pay unpadded");
  const link = newLink(1328n, POOL, ASSET_USDC, 4_000_000n);
  assert.equal(planClaim(me, link, 3, ZERO_ADDRESS, VAR).outputCount, 2, "claim pads");
  assert.equal(planClaim(me, link, 3, ZERO_ADDRESS, VAR_NOPAD).outputCount, 1, "claim unpadded");
  const partial = planUnshield(me, notes, ASSET_USDC, 4_000_000n, RECIPIENT, 0n, ZERO_ADDRESS, VAR);
  assert.equal(partial.outputCount, 1);
  assert.equal(partial.kind, "unshield");
  assert.equal(partial.outputs[0].amount, 6_000_000n, "change is output 0, the inserted leaf");
  const exact = planUnshield(me, notes, ASSET_USDC, 9_500_000n, RECIPIENT, 500_000n, RELAYER, VAR);
  assert.equal(exact.outputCount, 0);
  assert.equal(exact.kind, "exit", "exact unshield routes to emergencyExit");
  assert.equal(planUnshield(me, notes, ASSET_USDC, 10_000_000n, RECIPIENT).outputCount, undefined, "legacy unshield");
});

test("planExit sweeps the two largest notes, amount = total - fee, no change", () => {
  const notes = [owned(1_000_000n, 0), owned(5_000_000n, 1), owned(3_000_000n, 2)];
  const plan = planExit(me, notes, ASSET_USDC, RECIPIENT, 100_000n, RELAYER);
  assert.equal(plan.kind, "exit");
  assert.equal(plan.outputCount, 0);
  assert.equal(plan.extAmount, -7_900_000n);
  assert.deepEqual(plan.outputs.map((o) => o.amount), [0n, 0n]);
  assert.throws(() => planExit(me, notes, ASSET_USDC, ZERO_ADDRESS), /recipient/);
  assert.throws(() => planExit(me, notes, ASSET_USDC, RECIPIENT, 8_000_000n, RELAYER), /fee eats/);
  assert.throws(() => planExit(me, [], ASSET_USDC, RECIPIENT), /one or two/);
  const one = planExit(me, notes, ASSET_USDC, RECIPIENT, 0n, ZERO_ADDRESS, [notes[0]]);
  assert.equal(one.extAmount, -1_000_000n);
});

test("buildJoinSplit: 12 signals with outputCount, 11 legacy, skipped value refused", () => {
  const z = ZERO_ADDRESS;
  const extData = { recipient: z, relayer: z, encryptedOutput0: new Uint8Array(113), encryptedOutput1: new Uint8Array(113) };
  const note = (amount: bigint, blinding: bigint) => ({ tokenId: ASSET_USDC, amount, ownerPub: ownerPub(7n), blinding });
  const base = {
    leaves: [] as bigint[], tokenId: ASSET_USDC,
    inputs: [dummyInput(ASSET_USDC), dummyInput(ASSET_USDC)] as [ReturnType<typeof dummyInput>, ReturnType<typeof dummyInput>],
    outputs: [note(5n, 11n), note(0n, 12n)] as [ReturnType<typeof note>, ReturnType<typeof note>],
    extAmount: 5n, fee: 0n, publicAssetId: ASSET_USDC, chainId: 1328n, pool: POOL, extData,
  };
  const legacy = buildJoinSplit(base);
  assert.equal(legacy.publicSignals.length, 11);
  assert.equal(legacy.input.outputCount, undefined);
  const v = buildJoinSplit({ ...base, outputCount: 1 });
  assert.equal(v.publicSignals.length, 12);
  assert.equal(v.publicSignals[11], 1n);
  assert.equal(v.input.outputCount, "1");
  assert.throws(
    () => buildJoinSplit({ ...base, outputs: [note(5n, 11n), note(1n, 12n)], extAmount: 6n, outputCount: 1 }),
    /past outputCount/,
  );
  assert.throws(() => buildJoinSplit({ ...base, outputCount: 0 }), /past outputCount/);
  assert.throws(
    () => buildJoinSplit({ ...base, outputs: [note(0n, 11n), note(0n, 12n)], extAmount: 0n, outputCount: 0 }),
    /emergency exit/,
  );
  assert.throws(() => buildJoinSplit({ ...base, outputCount: 3 as never }), RangeError);
});

test("buildTx carries outputCount into the witness; routing picks ABI + function", () => {
  const notes = [owned(10_000_000n, 0)];
  const leaves = [notes[0].commitment];
  const exitPlan = planExit(me, notes, ASSET_USDC, RECIPIENT, 100_000n, RELAYER);
  const built = buildTx(exitPlan, me, leaves, 1328n, POOL, 27);
  assert.equal(built.witness.publicSignals.length, 12);
  assert.equal(built.witness.publicSignals[11], 0n);

  const fake = (kind: ProvedTx["kind"], outputCount?: 0 | 1 | 2): ProvedTx => ({
    kind, outputCount,
    proof: { a: [1n, 2n], b: [[3n, 4n], [5n, 6n]], c: [7n, 8n] },
    publicSignals: Array.from({ length: outputCount === undefined ? 11 : 12 }, (_, i) => BigInt(i)),
    nullifiers: [11n, 12n], commitments: [13n, 14n],
    extAmount: -5n, fee: 0n, publicAssetId: ASSET_USDC,
    ext: { recipient: RECIPIENT, relayer: ZERO_ADDRESS, encryptedOutput0Hex: "0x00", encryptedOutput1Hex: "0x00" },
    proveMs: 1,
  });
  assert.equal(poolFunctionName(fake("exit", 0)), "emergencyExit");
  assert.equal(poolFunctionName(fake("unshield", 1)), "transact");
  assert.equal(poolFunctionName(fake("shield", 1)), "shield");
  assert.equal(poolFunctionName(fake("unshield")), "transact", "legacy");
  assert.equal(poolAbiFor(fake("exit", 0)), BATIN_POOL_ABI_V2);
  assert.equal(poolAbiFor(fake("unshield")), BATIN_POOL_ABI);
  assert.equal((callArgs(fake("exit", 0))[1] as any).outputCount, 0n);
  assert.equal((callArgs(fake("unshield"))[1] as any).outputCount, undefined, "legacy args have no outputCount");
  const round = provedTxFromJSON(provedTxToJSON(fake("exit", 0)));
  assert.equal(round.outputCount, 0);
  assert.equal(round.kind, "exit");
  assert.equal(provedTxFromJSON(provedTxToJSON(fake("unshield"))).outputCount, undefined);
});
