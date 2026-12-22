// Private-base (CCTP) mode: hook framing, Iris parsing, quote flow with a mock adapter.
// The real executor is proven live on testnet (see deployments/base-sepolia.json); here we
// pin the wire formats and the solver state machine around it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeAbiParameters, parseAbiParameters, type Hex } from "viem";
import {
  buildHookData, encodeHookFrame, estimateForwardFee, fetchIrisMessage,
  parseHookFrames, requestForwardQuote, shieldPayloadFromProvedTx,
} from "../src/cctp.ts";
import { Solver, publicQuote } from "../src/solver.ts";
import { MockSeiWatcher } from "../src/seiWatcher.ts";
import { MockPayoutAdapter } from "../src/payout.ts";
import type { PrivateBaseAdapter, Quote } from "../src/types.ts";
import { deriveKeys, encodeAddress, generateSeed } from "../../sdk/src/keys.ts";
import { makeConfig, waitForStatus } from "./helpers.ts";

const RECEIVER = encodeAddress((() => {
  const k = deriveKeys(generateSeed());
  return { ownerPub: k.ownerPub, viewPub: k.viewPub };
})());

test("hook frames: v1 framing round-trips and matches the wrapper layout", () => {
  const hook = buildHookData("0x1234" as Hex);
  const bytes = Uint8Array.from(Buffer.from(hook.slice(2), "hex"));
  // cctp-forward frame: name right-padded to 24, version 1, length 0.
  assert.equal(Buffer.from(bytes.subarray(0, 12)).toString(), "cctp-forward");
  assert.deepEqual([...bytes.subarray(12, 24)], new Array(12).fill(0));
  assert.equal(new DataView(bytes.buffer).getUint32(24), 1);
  assert.equal(new DataView(bytes.buffer).getUint32(28), 0);
  const frames = parseHookFrames(bytes);
  assert.deepEqual(frames.map((f) => f.name), ["cctp-forward", "batin-shield"]);
  assert.deepEqual([...frames[1].payload], [0x12, 0x34]);
  assert.throws(() => parseHookFrames(bytes.subarray(0, bytes.length - 1)), /truncated/);
  assert.throws(() => encodeHookFrame("x".repeat(25), new Uint8Array(0)), /bad hook frame name/);
});

test("shield payload is abi.encode(Proof, TxArgs, ExtData)", () => {
  const tx: any = {
    proof: { a: [1n, 2n], b: [[3n, 4n], [5n, 6n]], c: [7n, 8n] },
    publicSignals: [0xaan],
    nullifiers: [0xbbn, 0xccn],
    commitments: [0xddn, 0xeen],
    extAmount: 2_950_000n, fee: 0n, publicAssetId: 2n, outputCount: 1,
    ext: {
      recipient: "0x0000000000000000000000000000000000000000",
      relayer: "0x0000000000000000000000000000000000000000",
      encryptedOutput0Hex: "0x" + "11".repeat(113),
      encryptedOutput1Hex: "0x" + "22".repeat(113),
    },
  };
  const payload = shieldPayloadFromProvedTx(tx);
  const [proof, args, ext] = decodeAbiParameters(
    parseAbiParameters("(uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256,uint256),(address,address,bytes,bytes)"),
    payload,
  ) as any;
  assert.deepEqual(proof[0], [1n, 2n]);
  assert.equal(args[3], 2_950_000n);
  assert.equal(args[5], 2n);
  assert.equal(args[6], 1n); // outputCount, freeze TxArgs
  assert.equal(ext[2], "0x" + "11".repeat(113));
});

test("Iris forward quote + fee estimate + message parsing (mock fetch)", async () => {
  const calls: { url: string; body?: any }[] = [];
  const fetchFn = async (url: string, init?: any) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    if (url.includes("/v2/quote/burn/usdc/16/6")) {
      return {
        ok: true, status: 200,
        json: async () => ({
          signedQuote: "0xabcd", feeTotalAmount: "57227",
          expiry: { mode: "TIMESTAMP", expiresAt: 1797340273 },
        }),
        text: async () => "",
      };
    }
    if (url.includes("/v2/burn/USDC/fees/16/6")) {
      return {
        ok: true, status: 200,
        json: async () => [{ finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 52208, med: 52208, high: 52383 } }],
        text: async () => "",
      };
    }
    if (url.includes("/v2/messages/16")) {
      return {
        ok: true, status: 200,
        json: async () => ({
          messages: [{
            status: "complete", message: "0x1234", attestation: "0x5678",
            forwardState: "COMPLETE", forwardTxHash: "0x" + "ab".repeat(32),
          }],
        }),
        text: async () => "",
      };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const q = await requestForwardQuote({
    irisUrl: "https://iris.example", amount: 2_942_773n,
    hookData: buildHookData("0x1234" as Hex), wrapper: "0xF0873772F0fA5c9c1ad22017F267a8eDB95D69B1",
    fetchFn: fetchFn as any,
  });
  assert.equal(q.fee, 57227n);
  assert.equal(q.signedQuote, "0xabcd");
  assert.equal(calls[0].body.requests[0].type, "FORWARD");
  assert.equal(calls[0].body.requests[0].params.destinationCaller, "0xF0873772F0fA5c9c1ad22017F267a8eDB95D69B1");
  assert.equal(await estimateForwardFee({ irisUrl: "https://iris.example", fetchFn: fetchFn as any }), 52208n);
  const m = await fetchIrisMessage({ irisUrl: "https://iris.example", burnTxHash: "0x" + "cd".repeat(32), fetchFn: fetchFn as any });
  assert.equal(m?.forwardState, "COMPLETE");
  assert.equal(m?.forwardTxHash, "0x" + "ab".repeat(32));
});

class FakePrivateAdapter implements PrivateBaseAdapter {
  executed: Quote[] = [];
  async quoteFee(input: { amountIn: string }) {
    const fee = 57227n;
    return { fee: fee.toString(), payoutAmount: (BigInt(input.amountIn) - fee).toString() };
  }
  async execute(quote: Quote, onStage: (patch: any) => void) {
    this.executed.push(quote);
    onStage({ stage: "approved", depositId: "3", forwardTxHash: "0x" + "ef".repeat(32), feePaid: quote.fee });
    return { txHash: "0x" + "ef".repeat(32) };
  }
}

function makeSolver(adapter: PrivateBaseAdapter | null) {
  return new Solver({
    config: makeConfig({ privateBaseEnabled: Boolean(adapter) }),
    payoutAdapter: new MockPayoutAdapter(),
    seiWatcher: new MockSeiWatcher(),
    privateBaseAdapter: adapter,
  });
}

test("private-base quote: near-zero fee, no inventory reserved, paid via adapter", async () => {
  const adapter = new FakePrivateAdapter();
  const solver = makeSolver(adapter);
  const before = solver.ledger.inventoryFor(84532);
  const quote = await solver.createQuote({
    chainId: 84532, amount: "3000000", mode: "private-base", batinAddress: RECEIVER,
  });
  assert.equal(quote.mode, "private-base");
  assert.equal(quote.fee, "57227"); // actual forwarding cost, not 0.5%
  assert.equal(quote.payoutAmount, "2942773");
  assert.equal(quote.destinationAddress, RECEIVER);
  assert.deepEqual(solver.ledger.inventoryFor(84532), before); // no reservation
  assert.equal(solver.verifyQuoteSignature(quote), true);
  const pub = publicQuote(quote) as any;
  assert.equal(pub.mode, "private-base");
  assert.equal(pub.destinationBatinAddress, RECEIVER);

  await solver.handleClaimSeen({ quoteId: quote.id, amount: "3000000", tokenId: "2" });
  const paid = await waitForStatus(solver, quote.id, "paid");
  assert.equal(paid.payoutTxHash, "0x" + "ef".repeat(32));
  assert.equal(paid.cctp?.stage, "approved");
  assert.equal(paid.cctp?.depositId, "3");
  assert.deepEqual(solver.ledger.inventoryFor(84532), before); // paidOut untouched
  assert.equal(adapter.executed.length, 1);
});

test("private-base quote validation: disabled, wrong chain, bad batin address", async () => {
  const off = makeSolver(null);
  await assert.rejects(
    off.createQuote({ chainId: 84532, amount: "3000000", mode: "private-base", batinAddress: RECEIVER }),
    (e: any) => e.code === "PRIVATE_BASE_DISABLED",
  );
  const on = makeSolver(new FakePrivateAdapter());
  await assert.rejects(
    on.createQuote({ chainId: 421614, amount: "3000000", mode: "private-base", batinAddress: RECEIVER }),
    (e: any) => e.code === "PRIVATE_BASE_UNSUPPORTED",
  );
  await assert.rejects(
    on.createQuote({ chainId: 84532, amount: "3000000", mode: "private-base", batinAddress: "0x1111111111111111111111111111111111111111" }),
    (e: any) => e.code === "BAD_ADDRESS",
  );
  // Public mode still works alongside, with inventory fee.
  const pub = await on.createQuote({
    chainId: 84532, amount: "3000000", destinationAddress: "0x1111111111111111111111111111111111111111",
  });
  assert.equal(pub.mode, "public");
  assert.equal(pub.fee, "100000");
});

test("executor quoteFee: cold quote uses buffered estimate, then cache serves exact fee", async () => {
  const { CctpPrivateBaseExecutor } = await import("../src/cctp.ts");
  let estimateCalls = 0;
  const fetchFn = async (url: string) => {
    if (url.includes("/v2/burn/USDC/fees/16/6")) {
      estimateCalls++;
      return {
        ok: true, status: 200,
        json: async () => [{ finalityThreshold: 2000, forwardFee: { low: 52169, med: 52169, high: 52341 } }],
        text: async () => "",
      };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const exec = new CctpPrivateBaseExecutor({
    seed: new Uint8Array(32).fill(1),
    evmPrivateKey: ("0x" + "11".repeat(32)) as Hex,
    wrapper: "0xF0873772F0fA5c9c1ad22017F267a8eDB95D69B1",
    irisUrl: "https://iris.example",
    seiRpcUrl: "http://127.0.0.1:1",
    baseRpcUrl: "http://127.0.0.1:1",
    relayerUrl: "http://127.0.0.1:1",
    feeCapUsdc: "500000",
    prover: async () => { throw new Error("quote path must not prove"); },
    fetchFn: fetchFn as any,
    log: () => {},
  });
  const cold = await exec.quoteFee({
    quoteId: "q1", invoiceRef: null, amountIn: "3000000", receiverBatinAddress: RECEIVER,
  });
  // 52169 * 1.15 rounded up = 59995, conservative vs observed signed fee 57110.
  assert.equal(cold.fee, "59995");
  assert.equal(cold.payoutAmount, "2940005");
  assert.equal(estimateCalls, 1);
});
