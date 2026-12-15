import { test } from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { StellarRelay, checkStellarSponsored } from "../src/stellarRelay.ts";
import { stellarProvedTxFromJSON } from "../../sdk/src/stellar/relay.ts";

const relayer = StellarSdk.Keypair.random();
const asp = StellarSdk.Keypair.random();
const txJson = (over: Record<string, unknown> = {}) => ({
  v: 1,
  proofA: "01".repeat(64), proofB: "02".repeat(128), proofC: "03".repeat(64),
  root: "123", nullifiers: ["1", "2"], commitments: ["3", "4"],
  extAmount: "0", fee: "0", publicAssetId: "0",
  recipient: null, relayer: relayer.publicKey(),
  ciphertexts: ["aabb", "ccdd"], ...over,
});

test("stellar relay gate: private send ok, shield/fee/wrong-relayer refused", () => {
  checkStellarSponsored(stellarProvedTxFromJSON(txJson()), relayer.publicKey());
  checkStellarSponsored(stellarProvedTxFromJSON(txJson({
    extAmount: "-100", publicAssetId: "2", recipient: asp.publicKey(),
  })), relayer.publicKey());
  assert.throws(() => checkStellarSponsored(
    stellarProvedTxFromJSON(txJson({ extAmount: "100", publicAssetId: "2" })), relayer.publicKey()), /never sponsored/);
  assert.throws(() => checkStellarSponsored(
    stellarProvedTxFromJSON(txJson({ fee: "1" })), relayer.publicKey()), /fee 0/);
  assert.throws(() => checkStellarSponsored(
    stellarProvedTxFromJSON(txJson({ relayer: asp.publicKey() })), relayer.publicKey()), /different relayer/);
  assert.throws(() => checkStellarSponsored(
    stellarProvedTxFromJSON(txJson({ recipient: asp.publicKey() })), relayer.publicKey()), /no recipient/);
});

test("stellar relay: separate keys enforced, info shape", () => {
  assert.throws(() => new StellarRelay({ relayerKp: relayer, aspKp: relayer }), /separate/);
  const r = new StellarRelay({ relayerKp: relayer, aspKp: asp });
  const info = r.info();
  assert.equal(info.relayer, relayer.publicKey());
  assert.equal(info.capabilities.shield, false);
  assert.equal(info.testnetOnly, true);
});
