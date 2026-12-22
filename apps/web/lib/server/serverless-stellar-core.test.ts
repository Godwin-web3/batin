import { test } from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { buildStellarRelay, stellarRelayConfigProblem } from "./serverless-stellar-core.ts";

// Throwaway testnet keypairs generated per run; no real secrets.
const relayer = StellarSdk.Keypair.random();
const asp = StellarSdk.Keypair.random();
const other = StellarSdk.Keypair.random();

test("unconfigured is a normal off state: null relay, no problem", () => {
  assert.equal(buildStellarRelay({}), null);
  assert.equal(stellarRelayConfigProblem({}), null);
  assert.equal(buildStellarRelay({ BATIN_STELLAR_RELAYER_SECRET: "  " }), null);
  assert.equal(stellarRelayConfigProblem({ STELLAR_ASP_SECRET: "" }), null);
});

test("valid split keys build a relay; info names both public accounts", () => {
  const relay = buildStellarRelay({
    BATIN_STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
  });
  assert.ok(relay);
  const info = relay.info();
  assert.equal(info.relayer, relayer.publicKey());
  assert.equal(info.aspPoster, asp.publicKey());
  assert.equal(info.network, "stellar-testnet");
  assert.equal(info.testnetOnly, true);
  assert.equal(info.capabilities.shield, false);
  assert.equal(info.capabilities.aspApprove, true);
  assert.equal(stellarRelayConfigProblem({
    BATIN_STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
  }), null);
});

test("legacy STELLAR_* names work; BATIN_* wins when both are set", () => {
  const legacy = buildStellarRelay({
    STELLAR_RELAYER_SECRET: relayer.secret(),
    STELLAR_ASP_SECRET: asp.secret(),
  });
  assert.equal(legacy?.relayer, relayer.publicKey());
  const both = buildStellarRelay({
    BATIN_STELLAR_RELAYER_SECRET: other.secret(),
    STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
    STELLAR_ASP_SECRET: relayer.secret(),
  });
  assert.equal(both?.relayer, other.publicKey());
  assert.equal(both?.aspPoster, asp.publicKey());
});

test("same account for relayer and ASP is refused", () => {
  const env = {
    BATIN_STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: relayer.secret(),
  };
  assert.equal(buildStellarRelay(env), null);
  assert.match(stellarRelayConfigProblem(env) ?? "", /same account/);
  // Same account via mixed env names is still the same account.
  assert.equal(buildStellarRelay({
    STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: relayer.secret(),
  }), null);
});

test("partial or invalid config fails closed, problem names vars not values", () => {
  const onlyRelayer = { BATIN_STELLAR_RELAYER_SECRET: relayer.secret() };
  assert.equal(buildStellarRelay(onlyRelayer), null);
  const p1 = stellarRelayConfigProblem(onlyRelayer) ?? "";
  assert.match(p1, /BATIN_STELLAR_ASP_SECRET/);
  assert.ok(!p1.includes(relayer.secret()));

  const garbage = {
    BATIN_STELLAR_RELAYER_SECRET: "not-a-secret",
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
  };
  assert.equal(buildStellarRelay(garbage), null);
  const p2 = stellarRelayConfigProblem(garbage) ?? "";
  assert.match(p2, /BATIN_STELLAR_RELAYER_SECRET/);
  assert.ok(!p2.includes("not-a-secret") && !p2.includes(asp.secret()));

  // Format-valid (S + 55 base32 chars) but bad checksum: still invalid.
  const badChecksum = {
    BATIN_STELLAR_RELAYER_SECRET: `S${"A".repeat(55)}`,
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
  };
  assert.equal(buildStellarRelay(badChecksum), null);
  assert.match(stellarRelayConfigProblem(badChecksum) ?? "", /relayer secret/);
});

test("malformed BATIN_* does not shadow a valid legacy fallback", () => {
  const relay = buildStellarRelay({
    BATIN_STELLAR_RELAYER_SECRET: "garbage",
    STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
  });
  assert.equal(relay?.relayer, relayer.publicKey());
});

test("pool/RPC overrides apply; invalid pool fails closed", () => {
  const poolId = StellarSdk.StrKey.encodeContract(Buffer.alloc(32, 7));
  const relay = buildStellarRelay({
    BATIN_STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
    STELLAR_POOL_ID: poolId,
    STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
  });
  assert.equal(relay?.pool, poolId);

  const badPool = {
    BATIN_STELLAR_RELAYER_SECRET: relayer.secret(),
    BATIN_STELLAR_ASP_SECRET: asp.secret(),
    STELLAR_POOL_ID: "CNOTAREALPOOL",
  };
  assert.equal(buildStellarRelay(badPool), null);
  assert.match(stellarRelayConfigProblem(badPool) ?? "", /STELLAR_POOL_ID/);
});
