import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as snarkjs from "snarkjs";
import {
  FIELD, ASSET_NONE, ASSET_SEI, ASSET_USDC, TAG_OWNER, TAG_COMMITMENT, TAG_NULLIFIER,
  buildJoinSplit, dummyInput, noteCommitment, nullifier, extDataHash, PUBLIC_INPUT_NAMES,
} from "../../sdk/src/index.ts";
import { lifecycle, note, alice, bob, spendable, CHAIN_ID, POOL, ZERO_ADDR, fakeCiphertext, type Scenario } from "./scenarios.ts";

import { WASM, ZKEY } from "./artifacts.ts";
const VKEY = JSON.parse(readFileSync(new URL("../build/verification_key.json", import.meta.url), "utf8"));
const CIRCUIT_SRC = readFileSync(new URL("../circuits/joinsplit.circom", import.meta.url), "utf8");

/** Witness generation runs every `===` as an assertion: a violated constraint throws. */
async function witnessOk(input: Record<string, unknown>): Promise<boolean> {
  try {
    await snarkjs.wtns.calculate(input, WASM, { type: "mem" });
    return true;
  } catch {
    return false;
  }
}
/** Returns the assertion message, or null if the witness was accepted. */
async function witnessError(input: Record<string, unknown>): Promise<string | null> {
  try {
    await snarkjs.wtns.calculate(input, WASM, { type: "mem" });
    return null;
  } catch (e) {
    return String((e as Error).message);
  }
}
/** "JoinSplit_<n> line: L" for the line in joinsplit.circom that contains `snippet`. */
function at(snippet: string): RegExp {
  const idx = CIRCUIT_SRC.split("\n").findIndex((l) => l.includes(snippet));
  if (idx < 0) throw new Error(`snippet not in circuit: ${snippet}`);
  return new RegExp(`JoinSplit_\\d+ line: ${idx + 1}\\b`);
}
/** Assert the witness is rejected, and by the intended constraint. */
async function rejects(input: Record<string, unknown>, where: RegExp) {
  const err = await witnessError(input);
  assert.notEqual(err, null, "witness unexpectedly accepted");
  assert.match(err!, where);
}
const C = {
  nullifier: () => at("inNf[i].out === inputNullifier[i]"),
  rootCheck: () => at("inRootOk[i].enabled <== inAmount[i]"),
  uniqueNf: () => at("sameNf.out === 0"),
  outCm: () => at("outCm[i].out === outputCommitment[i]"),
  outRange: () => at("outRange[i].in <== outAmount[i]"),
  idxRange: () => at("inIdxBits[i].in <== inLeafIndex[i]"),
  conservation: () => at("sumIns + extAmount === sumOuts + fee"),
  noneExt: () => at("isNone.out * extAmount === 0"),
  noneFee: () => at("isNone.out * fee === 0"),
  assetMatch: () => at("(1 - isNone.out) * (tokenId - publicAssetId) === 0"),
  dummyBan: () => at("isNone.out * sumInsZero.out === 0"),
  shieldDummy: () => at("extPositive * sumIns === 0"),
  ocRange: () => at("ocProd * (outputCount - 2) === 0"),
  ocSkip0: () => at("ocSkip0 * outAmount[0] === 0"),
  ocSkip1: () => at("(2 - outputCount) * outAmount[1] === 0"),
};
const s = (x: bigint) => x.toString();
const clone = (x: Record<string, unknown>) => structuredClone(x) as any;
const ext0 = { recipient: ZERO_ADDR, relayer: ZERO_ADDR, encryptedOutput0: fakeCiphertext("n0"), encryptedOutput1: fakeCiphertext("n1") };

let flow: Scenario[];
const proofs = new Map<string, { proof: unknown; publicSignals: string[] }>();
before(() => { flow = lifecycle(); });
// snarkjs/ffjavascript keeps worker threads alive; terminate the curve so the test process exits.
after(async () => { await (globalThis as any).curve_bn128?.terminate(); });

describe("spec constants inside the circuit", () => {
  test("domain tags in joinsplit.circom equal the SDK's keccak-derived tags", () => {
    for (const t of [TAG_OWNER, TAG_COMMITMENT, TAG_NULLIFIER]) assert.ok(CIRCUIT_SRC.includes(t.toString()), t.toString());
  });
  test("verification key has 12 public inputs", () => assert.equal(VKEY.nPublic, 12));
});

describe("valid proofs: shield, private transfer, claim, unshield", () => {
  for (const name of ["shield", "transfer", "claim", "unshield", "exit"]) {
    test(`${name}: prove + verify; public signals equal the TS-computed values in spec order`, async () => {
      const sc = flow.find((f) => f.name === name)!;
      const t0 = performance.now();
      const { proof, publicSignals } = await snarkjs.groth16.fullProve(sc.witness.input, WASM, ZKEY);
      const ms = performance.now() - t0;
      console.log(`  ${name}: fullProve ${ms.toFixed(0)} ms`);
      assert.equal(publicSignals.length, PUBLIC_INPUT_NAMES.length);
      // Cross-check: commitments/nullifiers/root/extDataHash computed in TypeScript == circuit's public signals
      assert.deepEqual(publicSignals, sc.witness.publicSignals.map(s));
      assert.ok(await snarkjs.groth16.verify(VKEY, publicSignals, proof));
      proofs.set(name, { proof, publicSignals });
    });
  }

  test("TS nullifiers/commitments are the circuit's (independent recomputation)", () => {
    const tr = flow.find((f) => f.name === "transfer")!;
    const inNote = tr.params.inputs[0];
    assert.equal(tr.witness.nullifiers[0], nullifier(noteCommitment(inNote.note), 0n, inNote.spendKey));
    assert.equal(tr.witness.commitments[0], noteCommitment(tr.params.outputs[0]));
    assert.equal(tr.witness.publicSignals[7], ASSET_NONE); // transfer exposes no asset
  });

  test("SEI boundary: shield of 2^96 - 1 wei is accepted", async () => {
    const max = (1n << 96n) - 1n;
    const w = buildJoinSplit({
      leaves: [], tokenId: ASSET_SEI, inputs: [dummyInput(ASSET_SEI), dummyInput(ASSET_SEI)],
      outputs: [note(alice, max, ASSET_SEI, "max"), note(alice, 0n, ASSET_SEI, "max-d")],
      extAmount: max, fee: 0n, publicAssetId: ASSET_SEI, chainId: CHAIN_ID, pool: POOL, extData: ext0, outputCount: 1,
    });
    assert.ok(await witnessOk(w.input));
  });
});

describe("committed proof vectors (consumed by Foundry)", () => {
  test("test-vectors/joinsplit-proofs.json: 5 cases, each verifies against the committed vkey", async () => {
    const v = JSON.parse(readFileSync(new URL("../../../test-vectors/joinsplit-proofs.json", import.meta.url), "utf8"));
    assert.deepEqual(v.cases.map((c: any) => c.name), ["shield", "transfer", "claim", "unshield", "exit"]);
    assert.deepEqual(v.publicInputNames, [...PUBLIC_INPUT_NAMES]);
    for (const c of v.cases) {
      // calldata form swaps G2 coordinates; rebuild the snarkjs proof object
      const proof = {
        pi_a: [BigInt(c.a[0]).toString(), BigInt(c.a[1]).toString(), "1"],
        pi_b: [[BigInt(c.b[0][1]).toString(), BigInt(c.b[0][0]).toString()], [BigInt(c.b[1][1]).toString(), BigInt(c.b[1][0]).toString()], ["1", "0"]],
        pi_c: [BigInt(c.c[0]).toString(), BigInt(c.c[1]).toString(), "1"],
        protocol: "groth16", curve: "bn128",
      };
      const pub = c.publicSignals.map((x: string) => BigInt(x).toString());
      assert.ok(await snarkjs.groth16.verify(VKEY, pub, proof), c.name);
      // extDataHash in the vector equals the SDK's computation over the vector's extData
      const e = c.extData;
      const hex = (h: string) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
      assert.equal(BigInt(c.publicSignals[10]), extDataHash({ recipient: e.recipient, relayer: e.relayer, encryptedOutput0: hex(e.encryptedOutput0), encryptedOutput1: hex(e.encryptedOutput1) }));
    }
  });
});

describe("tampered public inputs are rejected by the verifier", () => {
  test("changing any one of the 12 public signals breaks every valid proof", async () => {
    for (const [name, { proof, publicSignals }] of proofs) {
      for (let i = 0; i < publicSignals.length; i++) {
        const bad = [...publicSignals];
        bad[i] = ((BigInt(bad[i]) + 1n) % FIELD).toString();
        assert.equal(await snarkjs.groth16.verify(VKEY, bad, proof), false, `${name}: ${PUBLIC_INPUT_NAMES[i]}`);
      }
    }
  });
});

describe("constraint violations: witness generation must fail", () => {
  const sc = (n: string) => flow.find((f) => f.name === n)!;

  test("baseline: every lifecycle witness is accepted", async () => {
    for (const f of flow) assert.ok(await witnessOk(f.witness.input), f.name);
  });

  test("inflated output (outputs > inputs) fails conservation", async () => {
    const tr = sc("transfer");
    const outs = [...tr.params.outputs] as typeof tr.params.outputs;
    outs[1] = { ...outs[1], amount: outs[1].amount + 1n };
    const w = buildJoinSplit({ ...tr.params, outputs: outs });
    await rejects(w.input, C.conservation());
  });

  test("mixed asset: spending a USDC note as SEI fails (commitment not in tree)", async () => {
    const tr = sc("transfer");
    const asSei = { ...tr.params.inputs[0], note: { ...tr.params.inputs[0].note, tokenId: ASSET_SEI } };
    const w = buildJoinSplit({
      ...tr.params, tokenId: ASSET_SEI, inputs: [asSei, dummyInput(ASSET_SEI)],
      outputs: [note(bob, 10_000_000n, ASSET_SEI, "x"), note(alice, 0n, ASSET_SEI, "y")], outputCount: 1,
    });
    // TS builder places the USDC leaf's path, but the circuit recomputes the leaf with tokenId=SEI
    await rejects(w.input, C.rootCheck());
  });

  test("mixed asset: one USDC + one SEI input under a single tokenId fails", async () => {
    const sei = note(alice, 5n, ASSET_SEI, "sei-in");
    const usdc = note(alice, 5n, ASSET_USDC, "usdc-in");
    const leaves = [noteCommitment(sei), noteCommitment(usdc)];
    const w = buildJoinSplit({
      leaves, tokenId: ASSET_USDC, inputs: [spendable({ ...sei, tokenId: ASSET_USDC }, alice, 0), spendable(usdc, alice, 1)],
      outputs: [note(bob, 10n, ASSET_USDC, "o"), note(alice, 0n, ASSET_USDC, "o2")],
      extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, chainId: CHAIN_ID, pool: POOL, extData: ext0, outputCount: 2,
    });
    await rejects(w.input, C.rootCheck());
  });

  test("out of range: field wraparound (out0 = in + X, out1 = r - X) fails the 96-bit check", async () => {
    const tr = sc("transfer");
    const input = clone(tr.witness.input);
    const X = 1n << 100n;
    const out0 = 10_000_000n + X;
    const out1 = FIELD - X;
    // keep commitments consistent so only the range check can fail
    const o0 = { ...tr.params.outputs[0], amount: 0n };
    input.outAmount = [s(out0), s(out1)];
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    input.outputCommitment = [
      s(poseidon([TAG_COMMITMENT, ASSET_USDC, out0, o0.ownerPub, o0.blinding])),
      s(poseidon([TAG_COMMITMENT, ASSET_USDC, out1, tr.params.outputs[1].ownerPub, tr.params.outputs[1].blinding])),
    ];
    await rejects(input, C.outRange());
    // sanity: same mutation with in-range values that balance is accepted
    const ok = clone(tr.witness.input);
    assert.ok(await witnessOk(ok));
  });

  test("out of range: amount = 2^96 fails", async () => {
    const big = 1n << 96n;
    const input = clone(sc("shield").witness.input);
    input.outAmount = [s(big), "0"];
    input.extAmount = s(big);
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    const o = sc("shield").params.outputs[0];
    input.outputCommitment[0] = s(poseidon([TAG_COMMITMENT, ASSET_USDC, big, o.ownerPub, o.blinding]));
    await rejects(input, C.outRange());
  });

  test("wrong root fails membership", async () => {
    const input = clone(sc("transfer").witness.input);
    input.root = s(12345n);
    await rejects(input, C.rootCheck());
  });

  test("bad Merkle path fails", async () => {
    const input = clone(sc("claim").witness.input);
    input.inPathElements[0][5] = s(1n);
    await rejects(input, C.rootCheck());
  });

  test("dummy (amount 0) input skips membership even with a wrong root path", async () => {
    const input = clone(sc("claim").witness.input);
    input.inPathElements[1][0] = s(999n); // input 1 is the dummy
    assert.ok(await witnessOk(input));
  });

  test("duplicate nullifier: the same note in both inputs fails", async () => {
    const tr = sc("transfer");
    const w = buildJoinSplit({
      ...tr.params, inputs: [tr.params.inputs[0], tr.params.inputs[0]],
      outputs: [note(bob, 20_000_000n, ASSET_USDC, "dup"), note(alice, 0n, ASSET_USDC, "dup2")], outputCount: 1,
    });
    assert.equal(w.nullifiers[0], w.nullifiers[1]);
    await rejects(w.input, C.uniqueNf());
  });

  test("nullifier for a different leafIndex is rejected", async () => {
    const input = clone(sc("transfer").witness.input);
    const n = sc("transfer").params.inputs[0];
    input.inputNullifier[0] = s(nullifier(noteCommitment(n.note), 1n, n.spendKey));
    await rejects(input, C.nullifier());
  });

  test("output commitment that doesn't match the output note fails", async () => {
    const input = clone(sc("transfer").witness.input);
    input.outBlinding[0] = s(7n);
    await rejects(input, C.outCm());
  });

  test("publicAssetId = 0 with fee > 0 fails", async () => {
    const tr = sc("transfer");
    const outs = [tr.params.outputs[0], { ...tr.params.outputs[1], amount: tr.params.outputs[1].amount - 1n }] as typeof tr.params.outputs;
    const w = buildJoinSplit({ ...tr.params, outputs: outs, fee: 1n });
    await rejects(w.input, C.noneFee());
  });

  test("publicAssetId = 0 with extAmount != 0 fails (both signs)", async () => {
    const tr = sc("transfer");
    const less = [tr.params.outputs[0], { ...tr.params.outputs[1], amount: tr.params.outputs[1].amount - 1n }] as typeof tr.params.outputs;
    await rejects(buildJoinSplit({ ...tr.params, outputs: less, extAmount: -1n }).input, C.noneExt());
    // Positive sign hand-built: the SDK builder now refuses extAmount > 0
    // with a real input (shield-dummy-only) before the circuit sees it.
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    const input = clone(tr.witness.input);
    input.extAmount = "1";
    input.outAmount = [s(tr.params.outputs[0].amount), s(tr.params.outputs[1].amount + 1n)];
    input.outputCommitment[1] = s(poseidon([TAG_COMMITMENT, ASSET_USDC,
      tr.params.outputs[1].amount + 1n, tr.params.outputs[1].ownerPub, tr.params.outputs[1].blinding]));
    await rejects(input, C.noneExt());
  });

  test("publicAssetId != private tokenId fails (unshield USDC labelled as SEI)", async () => {
    const un = sc("unshield");
    await rejects(buildJoinSplit({ ...un.params, publicAssetId: ASSET_SEI }).input, C.assetMatch());
  });

  test("dummy-only private transfer fails (anti-spam ban)", async () => {
    // Two dummy inputs, two zero outputs, publicAssetId = 0: conservation
    // balances, so only the ban can reject it. Built by hand because the SDK
    // builder now refuses to construct it.
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    const tr = sc("transfer");
    const input = clone(tr.witness.input);
    input.inAmount = ["0", "0"];
    input.outAmount = ["0", "0"];
    input.outputCommitment = tr.params.outputs.map((o) =>
      s(poseidon([TAG_COMMITMENT, ASSET_USDC, 0n, o.ownerPub, o.blinding])));
    input.inputNullifier = tr.params.inputs.map((i) =>
      s(nullifier(noteCommitment({ ...i.note, amount: 0n }), BigInt(i.leafIndex), i.spendKey)));
    await rejects(input, C.dummyBan());
    // Shield shape (public asset, dummy inputs, real extAmount) stays valid:
    assert.ok(await witnessOk(sc("shield").witness.input));
  });

  test("shield burning a real note fails (extAmount > 0 => dummy inputs only)", async () => {
    // Dave finding 4: a shield proof that also spends a real note balances
    // by conservation (10M in + 1M extAmount = 4M + 7M out), but shield
    // callers account only for extAmount (pool backing/pull, escrow sweep
    // checks outputCommitment[0] only, CCTP refund returns extAmount only),
    // so the burned note's value escapes that accounting. Hand-built from
    // the transfer witness because the SDK builder now refuses this shape.
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    const tr = sc("transfer"); // spends alice's real 10M note at leaf 0
    for (const outs of [[4_000_000n, 7_000_000n], [1_000_000n, 10_000_000n]] as const) {
      // second shape is the escrow-sweep form: output 0 equals extAmount
      // (passes the sweep commitment check), output 1 pockets the real note.
      const input = clone(tr.witness.input);
      input.extAmount = "1000000";
      input.publicAssetId = s(ASSET_USDC);
      input.outAmount = outs.map(s);
      input.outputCommitment = tr.params.outputs.map((o, i) =>
        s(poseidon([TAG_COMMITMENT, ASSET_USDC, outs[i], o.ownerPub, o.blinding])));
      await rejects(input, C.shieldDummy());
    }
    // The SDK builder mirrors the circuit and refuses to build it at all.
    assert.throws(
      () => buildJoinSplit({ ...tr.params, extAmount: 1_000_000n, publicAssetId: ASSET_USDC }),
      /shield must use dummy inputs only/,
    );
    // Honest shapes stay valid: dummy-input shield (extAmount > 0),
    // real-input transfer (extAmount = 0), unshield and exit (extAmount < 0).
    for (const name of ["shield", "transfer", "unshield", "exit"]) {
      assert.ok(await witnessOk(sc(name).witness.input), name);
    }
  });

  test("outputCount: value hiding in a skipped output fails", async () => {
    // count 1 but outAmount[1] = change > 0: the pool would insert only
    // output 0, so that change value would vanish from the tree. Hand-built
    // because the SDK builder refuses this shape before proving.
    const input = clone(sc("transfer").witness.input);
    input.outputCount = "1";
    await rejects(input, C.ocSkip1());
    // count 0 with a real output 0 (exit that also creates a note) fails too.
    const exit = clone(sc("exit").witness.input);
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    const o = sc("exit").params.outputs[0];
    exit.outAmount = ["900000", "0"];
    exit.outputCommitment[0] = s(poseidon([TAG_COMMITMENT, ASSET_USDC, 900000n, o.ownerPub, o.blinding]));
    exit.extAmount = "0"; // keep conservation: ins 1,000,000 = out 900,000 + fee 100,000
    await rejects(exit, C.ocSkip0());
  });

  test("outputCount outside {0,1,2} fails", async () => {
    for (const bad of ["3", s(FIELD - 1n)]) {
      const input = clone(sc("transfer").witness.input);
      input.outputCount = bad;
      await rejects(input, C.ocRange());
    }
  });

  test("outputCount 2 with zero padding output is accepted (uniform shape)", async () => {
    const claim = sc("claim"); // count 1 in the lifecycle
    const padded = buildJoinSplit({ ...claim.params, outputCount: 2 });
    assert.ok(await witnessOk(padded.input));
    assert.equal(padded.publicSignals[11], 2n);
  });

  test("outputCount 0 private transfer fails (exit shape only)", async () => {
    // Real input, zero outputs, publicAssetId = 0: conservation cannot balance
    // (extAmount and fee are forced 0), so no private zero-output spend exists.
    const input = clone(sc("transfer").witness.input);
    input.outputCount = "0";
    const { poseidon } = await import("../../sdk/src/poseidon.ts");
    input.outAmount = ["0", "0"];
    input.outputCommitment = sc("transfer").params.outputs.map((o) =>
      s(poseidon([TAG_COMMITMENT, ASSET_USDC, 0n, o.ownerPub, o.blinding])));
    const err = await witnessError(input);
    assert.notEqual(err, null);
  });

  test("leafIndex >= 2^27 fails", async () => {
    const input = clone(sc("transfer").witness.input);
    const n = sc("transfer").params.inputs[0];
    const big = 1n << 27n;
    input.inLeafIndex[0] = s(big);
    input.inputNullifier[0] = s(nullifier(noteCommitment(n.note), big, n.spendKey));
    await rejects(input, C.idxRange());
  });
});
