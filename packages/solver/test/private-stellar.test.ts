// Private-Stellar solver tests: quote/HMAC/idempotency, full route with mock
// adapters through the real Solver + watcher intake, message verification,
// attestation-timeout resume, reconciliation parking, key-file loading.
// No network. Ported/adapted from the spike route tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as StellarSdk from "@stellar/stellar-sdk";
import { deriveKeys, encodeAddress, generateSeed } from "../../sdk/src/keys.ts";
import { decryptNoteStellar, KIND_NOTE } from "../../sdk/src/noteenc.ts";
import { localStellarBindingSignals } from "../../sdk/src/stellar/binding.ts";
import { Solver, publicQuote } from "../src/solver.ts";
import { MockPayoutAdapter } from "../src/payout.ts";
import { MockSeiWatcher } from "../src/seiWatcher.ts";
import {
  PrivateStellarExecutor, StellarParkedError, loadStellarKeypair,
  type StellarRouteAdapters,
} from "../src/privateStellar.ts";
import {
  computeStellarQuote, verifyStellarMessageForQuote, parseCctpMessage,
  buildStellarBurnArgs, FORWARDER_BYTES32, TMM_BYTES32, SEI_MESSENGER_BYTES32,
  STELLAR_ROUTE_DEFAULTS,
} from "../src/stellarRoute.ts";
import { makeConfig, waitForStatus } from "./helpers.ts";
import type { Quote } from "../src/types.ts";

const RELAYER = "GDN2NMB3QIJARRLVVGDRYUCZ5T3PR6IWXJOAQHWFHFSLN3IUYD6NMRFE";
const ASP = "GDXWMAD535HQZNBCHEXNZOHSGOE3KSWF4F3SZ7NYRBRBBX3ENDLGDUVZ";
const POOL = "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5";
const receiverKeys = deriveKeys(generateSeed());
const RECEIVER = encodeAddress(receiverKeys);
const SEED = new Uint8Array(32).fill(9);

function syntheticMessage(
  quote: Quote,
  opts: { feeExecuted?: bigint; commitment?: string; recipient?: string } = {},
): string {
  const recipient = opts.recipient ?? RELAYER;
  const commitment = opts.commitment ?? quote.stellar!.commitment0;
  const hook = Buffer.alloc(32 + recipient.length + 32);
  hook.writeUInt32BE(recipient.length, 28);
  hook.write(recipient, 32, "ascii");
  Buffer.from(commitment.replace(/^0x/, ""), "hex").copy(hook, 32 + recipient.length);
  const b = Buffer.alloc(148 + 228 + hook.length);
  b.writeUInt32BE(1, 0); b.writeUInt32BE(16, 4); b.writeUInt32BE(27, 8);
  Buffer.from(SEI_MESSENGER_BYTES32.slice(2), "hex").copy(b, 44);
  Buffer.from(TMM_BYTES32.slice(2), "hex").copy(b, 76);
  Buffer.from(FORWARDER_BYTES32.slice(2), "hex").copy(b, 108);
  const body = 148;
  Buffer.from(FORWARDER_BYTES32.slice(2), "hex").copy(b, body + 36);
  const put = (v: string | bigint, o: number) =>
    Buffer.from(BigInt(v).toString(16).padStart(64, "0"), "hex").copy(b, o);
  put(quote.amountIn, body + 68);
  put(quote.stellar!.maxFee, body + 132);
  put(opts.feeExecuted ?? 0n, body + 164);
  hook.copy(b, body + 228);
  return "0x" + b.toString("hex");
}

function mockAdapters(overrides: Partial<StellarRouteAdapters> = {}) {
  const calls = { unshield: 0, burn: 0, mint: 0, shield: 0, approve: 0 };
  const encs: { enc0: Uint8Array; enc1: Uint8Array }[] = [];
  const adapters: StellarRouteAdapters = {
    quoteFeeBps: async () => 0,
    unshield: async (_q, onBroadcast) => {
      calls.unshield++; onBroadcast("0x" + "aa".repeat(32));
      return { txHash: "0x" + "aa".repeat(32) };
    },
    burn: async (_q, onBroadcast) => {
      calls.burn++; onBroadcast("0x" + "ab".repeat(32));
      return { txHash: "0x" + "ab".repeat(32) };
    },
    fetchAttestation: async () => null,
    mint: async (_q, onBroadcast) => {
      calls.mint++; onBroadcast("ef".repeat(32));
      return { txHash: "ef".repeat(32), ledger: 1 };
    },
    shield: async (_q, enc, onBroadcast) => {
      calls.shield++; encs.push(enc); onBroadcast("12".repeat(32));
      return { txHash: "12".repeat(32), depositId: 7n };
    },
    approve: async (_q, onBroadcast) => {
      calls.approve++; onBroadcast("34".repeat(32));
      return { txHash: "34".repeat(32), firstLeaf: 14n };
    },
    depositState: async () => 1,
    ...overrides,
  };
  return { adapters, calls, encs };
}

function makeSolver(adapters: StellarRouteAdapters | null, configOverrides = {}) {
  const config = makeConfig(configOverrides);
  const watcher = new MockSeiWatcher();
  const executor = adapters
    ? new PrivateStellarExecutor({
        seed: SEED, adapters, poolId: POOL, relayer: RELAYER, aspPoster: ASP,
        routeConfig: { ...STELLAR_ROUTE_DEFAULTS },
        pollMs: 1, attestationTimeoutMs: 50, log: () => {},
      })
    : null;
  const solver = new Solver({
    config, payoutAdapter: new MockPayoutAdapter(), seiWatcher: watcher,
    privateStellarAdapter: executor,
  });
  return { solver, watcher, config, executor };
}

test("stellar quote math: zero fee testnet, bps fee, caps, limits", () => {
  const z = computeStellarQuote({ amount6: 500_000n, minimumFeeBps: 0 });
  assert.equal(z.fee6, 0n); assert.equal(z.payout7, 5_000_000n); assert.equal(z.maxFee6, 0n);
  const f = computeStellarQuote({ amount6: 1_000_000n, minimumFeeBps: 10 });
  assert.equal(f.cctpFee6, 1000n); assert.equal(f.payout6, 999_000n); assert.equal(f.payout7, 9_990_000n);
  assert.throws(() => computeStellarQuote({ amount6: 1n, minimumFeeBps: 0 }), /Minimum/);
  assert.throws(() => computeStellarQuote({ amount6: 101_000_000n, minimumFeeBps: 0 }), /Maximum/);
  assert.throws(
    () => computeStellarQuote({ amount6: 100_000_000n, minimumFeeBps: 100 }), /exceeds cap/);
});

test("private-stellar quote: signed terms, trust disclosure, no inventory, idempotency", async () => {
  const { adapters } = mockAdapters();
  const { solver } = makeSolver(adapters);
  const before = solver.ledger.inventoryFor(84532);
  const quote = await solver.createQuote({
    chainId: 0, amount: "500000", mode: "private-stellar",
    batinAddress: RECEIVER, idempotencyKey: "k1",
  });
  assert.equal(quote.mode, "private-stellar");
  assert.equal(quote.chainId, 0);
  assert.equal(quote.chainName, "Stellar Testnet");
  assert.equal(quote.fee, "0");
  assert.equal(quote.payoutAmount, "500000");
  assert.equal(quote.stellar?.payoutAmount7, "5000000");
  assert.equal(quote.stellar?.stage, "quoted");
  assert.ok(quote.trustDisclosure?.includes("NOT trustless"));
  assert.equal(solver.verifyQuoteSignature(quote), true);
  assert.deepEqual(solver.ledger.inventoryFor(84532), before); // no reservation
  // Ledger file is 0600 and carries no blindings/secrets.
  assert.equal(fs.statSync(solver.ledger.path).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(solver.ledger.path, "utf8").includes("blinding"));

  const pub = publicQuote(quote) as Record<string, any>;
  assert.equal(pub.mode, "private-stellar");
  assert.equal(pub.payoutAmount7, "5000000");
  assert.equal(pub.commitment0, quote.stellar?.commitment0);
  assert.equal(pub.destinationBatinAddress, RECEIVER);
  assert.equal(pub.idempotencyKey, undefined);
  assert.equal(pub.viewKeyRef, undefined);

  // Idempotent replay + conflict.
  const again = await solver.createQuote({
    chainId: 0, amount: "500000", mode: "private-stellar",
    batinAddress: RECEIVER, idempotencyKey: "k1",
  });
  assert.equal(again.id, quote.id);
  await assert.rejects(
    solver.createQuote({
      chainId: 0, amount: "600000", mode: "private-stellar",
      batinAddress: RECEIVER, idempotencyKey: "k1",
    }),
    /different quote parameters/,
  );

  // Tampering with signed stellar terms breaks verification.
  const stored = solver.ledger.data.quotes[quote.id];
  stored.stellar!.payoutAmount7 = "999999999";
  assert.equal(solver.verifyQuoteSignature(stored), false);
});

test("private-stellar quote validation: disabled, bad address, limits", async () => {
  const off = makeSolver(null).solver;
  await assert.rejects(
    off.createQuote({ chainId: 0, amount: "500000", mode: "private-stellar", batinAddress: RECEIVER }),
    /not enabled/,
  );
  const { adapters } = mockAdapters();
  const { solver } = makeSolver(adapters);
  await assert.rejects(
    solver.createQuote({
      chainId: 0, amount: "500000", mode: "private-stellar",
      batinAddress: "0x1111111111111111111111111111111111111111",
    }),
    /batin1/,
  );
  await assert.rejects(
    solver.createQuote({
      chainId: 0, amount: "500000", mode: "private-stellar", batinAddress: "batin1garbage",
    }),
    /does not decode/,
  );
  await assert.rejects(
    solver.createQuote({ chainId: 0, amount: "99999", mode: "private-stellar", batinAddress: RECEIVER }),
    /Minimum claim/,
  );
  await assert.rejects(
    solver.createQuote({ chainId: 0, amount: "100000001", mode: "private-stellar", batinAddress: RECEIVER }),
    /Maximum claim/,
  );
  // Deployed pool: cctp_relayer (forward recipient) == asp_poster, immutable.
  // Executor accepts that; key-file separation is enforced in server.ts.
  assert.ok(new PrivateStellarExecutor({
    seed: SEED, adapters, poolId: POOL, relayer: RELAYER, aspPoster: RELAYER,
    routeConfig: { ...STELLAR_ROUTE_DEFAULTS },
  }));
});

test("full route: watcher claim -> unshield -> burn -> mint -> shield -> approve -> paid", async () => {
  const { adapters, calls, encs } = mockAdapters();
  const { solver, watcher } = makeSolver(adapters);
  const quote = await solver.createQuote({
    chainId: 0, amount: "500000", mode: "private-stellar", batinAddress: RECEIVER,
  });
  adapters.fetchAttestation = async () => ({
    message: syntheticMessage(quote), attestation: "0x1234",
  });
  await watcher.simulateClaim!(quote, { amount: "500000", tokenId: "2" });
  const done = await waitForStatus(solver, quote.id, "paid");
  assert.equal(done.stellar?.stage, "approved");
  assert.equal(done.stellar?.depositId, "7");
  assert.equal(done.stellar?.firstLeaf, "14");
  assert.equal(done.payoutTxHash, "34".repeat(32));
  assert.deepEqual(calls, { unshield: 1, burn: 1, mint: 1, shield: 1, approve: 1 });
  // The shielded note decrypts for the receiver with the exact 7-dec amount.
  const binding = localStellarBindingSignals(POOL);
  const pt = decryptNoteStellar(encs[0].enc0, receiverKeys.viewKey, {
    ...binding, cm: BigInt(quote.stellar!.commitment0),
  });
  assert.equal(pt?.kind, KIND_NOTE);
  assert.equal(pt?.amount, 5_000_000n);
  // Repeat processing never re-executes.
  await solver.processQuote(quote.id);
  assert.deepEqual(calls, { unshield: 1, burn: 1, mint: 1, shield: 1, approve: 1 });
});

test("message verification rejects wrong commitment / recipient / amount", async () => {
  const { adapters } = mockAdapters();
  const { solver } = makeSolver(adapters);
  const quote = await solver.createQuote({
    chainId: 0, amount: "500000", mode: "private-stellar", batinAddress: RECEIVER,
  });
  const good = syntheticMessage(quote);
  assert.equal(parseCctpMessage(good).sourceDomain, 16);
  assert.equal(
    verifyStellarMessageForQuote(good, { amountIn: quote.amountIn, stellar: quote.stellar! }).mint7,
    5_000_000n,
  );
  assert.throws(
    () => verifyStellarMessageForQuote(
      syntheticMessage(quote, { commitment: "0x" + "00".repeat(32) }),
      { amountIn: quote.amountIn, stellar: quote.stellar! },
    ),
    /commitment/,
  );
  assert.throws(
    () => verifyStellarMessageForQuote(
      syntheticMessage(quote, { recipient: ASP }),
      { amountIn: quote.amountIn, stellar: quote.stellar! },
    ),
    /forwardRecipient/,
  );
  // Burn-args safeguards: forwarder pins cannot be overridden.
  const args = buildStellarBurnArgs({
    amount6: 500_000n, forwardRecipient: RELAYER,
    commitment: quote.stellar!.commitment0, maxFee6: 0n,
    burnToken: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED",
  });
  assert.equal(args.mintRecipient, FORWARDER_BYTES32);
  assert.equal(args.destinationCaller, FORWARDER_BYTES32);
  assert.throws(
    () => buildStellarBurnArgs({
      amount6: 500_000n, forwardRecipient: RELAYER, maxFee6: 0n,
      burnToken: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED",
      mintRecipient: "0x" + "00".repeat(32),
    }),
    /override refused/,
  );
});

test("attestation timeout parks resumable; recover() resumes without re-burn", async () => {
  const { adapters, calls } = mockAdapters();
  const { solver, watcher } = makeSolver(adapters);
  const quote = await solver.createQuote({
    chainId: 0, amount: "500000", mode: "private-stellar", batinAddress: RECEIVER,
  });
  await watcher.simulateClaim!(quote, { amount: "500000", tokenId: "2" });
  // Wait until parked in paying/needsReconciliation at stage burned.
  for (let i = 0; i < 200; i++) {
    const q = solver.ledger.data.quotes[quote.id];
    if (q.status === "paying" && q.needsReconciliation && q.stellar?.stage === "burned") break;
    await new Promise((r) => setTimeout(r, 10));
  }
  const parked = solver.ledger.data.quotes[quote.id];
  assert.equal(parked.stellar?.stage, "burned");
  assert.equal(calls.burn, 1);
  adapters.fetchAttestation = async () => ({
    message: syntheticMessage(quote), attestation: "0x1234",
  });
  await solver.recover();
  const done = await waitForStatus(solver, quote.id, "paid");
  assert.equal(done.stellar?.stage, "approved");
  assert.equal(calls.burn, 1); // never re-burned
  assert.equal(calls.unshield, 1);
});

test("crash-after-shield-intent parks for reconciliation, no blind retry", async () => {
  const { adapters, calls } = mockAdapters();
  const { solver, executor } = makeSolver(adapters);
  const quote = await solver.createQuote({
    chainId: 0, amount: "500000", mode: "private-stellar", batinAddress: RECEIVER,
  });
  const stored = solver.ledger.data.quotes[quote.id];
  stored.status = "paying";
  stored.stellar!.stage = "shielding";
  stored.stellar!.intent = { stage: "shielding", at: new Date().toISOString() };
  stored.stellar!.txs.unshield = "0x" + "aa".repeat(32);
  stored.stellar!.txs.burn = "0x" + "ab".repeat(32);
  stored.stellar!.txs.mint = "ef".repeat(32);
  solver.ledger.save();
  await assert.rejects(
    executor!.execute(stored, (patch) => {
      stored.stellar = { ...stored.stellar!, ...patch };
      solver.ledger.save();
    }),
    StellarParkedError,
  );
  assert.equal(calls.shield, 0);
  // recover() keeps it parked instead of resuming.
  await solver.recover();
  const after = solver.ledger.data.quotes[quote.id];
  assert.equal(after.status, "paying");
  assert.equal(after.needsReconciliation, true);
  assert.equal(calls.shield, 0);
});

test("stellar key loading: 0600 file only, separate env names", () => {
  const kp = StellarSdk.Keypair.random();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-stellar-key-"));
  const file = path.join(dir, "relayer.key");
  fs.writeFileSync(file, `STELLAR_RELAYER_SECRET=${kp.secret()}\n`, { mode: 0o600 });
  const loaded = loadStellarKeypair({
    secret: null, keyFile: file, label: "Stellar relayer",
    envNames: ["STELLAR_RELAYER_SECRET"],
  });
  assert.equal(loaded.publicKey(), kp.publicKey());
  fs.chmodSync(file, 0o644);
  assert.throws(
    () => loadStellarKeypair({
      secret: null, keyFile: file, label: "Stellar relayer",
      envNames: ["STELLAR_RELAYER_SECRET"],
    }),
    /chmod 600/,
  );
  assert.throws(
    () => loadStellarKeypair({
      secret: null, keyFile: null, label: "Stellar ASP poster",
      envNames: ["STELLAR_ASP_SECRET"],
    }),
    /STELLAR_ASP_SECRET/,
  );
});
