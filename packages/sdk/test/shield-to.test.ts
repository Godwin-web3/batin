// planShieldTo: shield public funds into someone else's Batin address (private Base claiming:
// the solver shields CCTP-minted USDC on Base for a receiver who never signs there).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASSET_USDC, buildTx, decodeAddress, deriveKeys, encodeAddress, generateSeed,
  planShield, planShieldTo, scanEvents, type PoolEvents,
} from "../src/index.ts";

const CHAIN = 84532n;
const POOL = "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27";

test("planShieldTo credits the receiver, not the depositor, after approval", () => {
  const solver = deriveKeys(generateSeed());
  const receiver = deriveKeys(generateSeed());
  const receiverAddr = decodeAddress(encodeAddress({ ownerPub: receiver.ownerPub, viewPub: receiver.viewPub }));

  const built = buildTx(planShieldTo(solver, ASSET_USDC, 2_950_000n, receiverAddr), solver, [], CHAIN, POOL);
  assert.equal(built.plan.kind, "shield");
  assert.equal(built.plan.extAmount, 2_950_000n);
  assert.equal(built.plan.outputs[0].amount, 2_950_000n);
  assert.equal(built.plan.outputs[1].amount, 0n);

  const ev: PoolEvents = {
    deposits: [{
      id: 0n, depositor: "0xwrapper", assetId: ASSET_USDC, amount: 2_950_000n,
      c0: built.witness.commitments[0], c1: built.witness.commitments[1],
      enc0: built.ciphertexts[0], enc1: built.ciphertexts[1],
    }],
    approved: [{ id: 0n, firstLeafIndex: 0n }],
    refunded: [],
    commitments: [
      { cm: built.witness.commitments[0], leafIndex: 0, enc: new Uint8Array(0) },
      { cm: built.witness.commitments[1], leafIndex: 1, enc: new Uint8Array(0) },
    ],
    nullifiers: [],
  };
  // Receiver sees the full amount; depositor sees only its zero padding note.
  assert.equal(scanEvents(ev, receiver, CHAIN, POOL).balances["2"], 2_950_000n);
  assert.equal(scanEvents(ev, solver, CHAIN, POOL).balances["2"] ?? 0n, 0n);
  assert.equal(scanEvents(ev, receiver, CHAIN, POOL).deposits[0].mine, true);
});

test("planShield is planShieldTo self; zero/negative amounts are refused", () => {
  const me = deriveKeys(generateSeed());
  const self = planShield(me, ASSET_USDC, 1_000_000n);
  assert.equal(self.outputs[0].to.kind, "address");
  if (self.outputs[0].to.kind === "address") assert.equal(self.outputs[0].to.address.ownerPub, me.ownerPub);
  assert.throws(() => planShieldTo(me, ASSET_USDC, 0n, { ownerPub: me.ownerPub, viewPub: me.viewPub }));
  assert.throws(() => planShield(me, ASSET_USDC, -1n));
});
