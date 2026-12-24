import { test } from "node:test";
import assert from "node:assert/strict";
import { PreparedProof, bindingKey } from "./prepared-proof.ts";

const key = (amount: string) => bindingKey({ kind: "send", chain: "base", asset: 2, amount, to: "batin1abc" });
const tick = () => new Promise((r) => setTimeout(r, 5));

test("binding key changes with every bound field", () => {
  const base = { kind: "send" as const, chain: "base", asset: 2, amount: "100", to: "batin1abc" };
  const k = bindingKey(base);
  assert.notEqual(bindingKey({ ...base, amount: "101" }), k);
  assert.notEqual(bindingKey({ ...base, to: "batin1xyz" }), k);
  assert.notEqual(bindingKey({ ...base, chain: "sei" }), k);
  assert.notEqual(bindingKey({ ...base, asset: 3 }), k);
  assert.notEqual(bindingKey({ ...base, kind: "link" }), k);
  assert.equal(bindingKey({ ...base, to: "BATIN1ABC" }), k); // recipient case-insensitive
});

test("ready proof is taken once, for its exact key only", async () => {
  const p = new PreparedProof<string>();
  p.start(key("100"), async () => "proof-100");
  await tick();
  assert.equal(p.stateFor(key("100")), "ready");
  assert.equal(await p.take(key("101")), null); // amount changed: never submit
  assert.equal(await p.take(key("100")), "proof-100");
  assert.equal(await p.take(key("100")), null); // consumed: no double submit
});

test("take waits for a still-running background prove", async () => {
  const p = new PreparedProof<string>();
  let release!: (v: string) => void;
  p.start(key("100"), () => new Promise((r) => { release = r; }));
  const taken = p.take(key("100"));
  release("proof");
  assert.equal(await taken, "proof");
});

test("invalidate during proving discards the late result", async () => {
  const p = new PreparedProof<string>();
  let release!: (v: string) => void;
  p.start(key("100"), () => new Promise((r) => { release = r; }));
  const taken = p.take(key("100"));
  p.invalidate(); // user tapped Change while proving
  release("stale-proof");
  assert.equal(await taken, null);
  await tick();
  assert.equal(p.stateFor(key("100")), "idle");
  assert.equal(await p.take(key("100")), null);
});

test("starting a new key supersedes the old proof", async () => {
  const p = new PreparedProof<string>();
  p.start(key("100"), async () => "old");
  await tick();
  p.start(key("200"), async () => "new");
  await tick();
  assert.equal(await p.take(key("100")), null);
  assert.equal(await p.take(key("200")), "new");
});

test("failed background prove falls back (take returns null, state error)", async () => {
  const p = new PreparedProof<string>();
  p.start(key("100"), async () => { throw new Error("worker crashed"); });
  await tick();
  assert.equal(p.stateFor(key("100")), "error");
  assert.equal(await p.take(key("100")), null);
});

test("expired prepared proof is not taken", async () => {
  let now = 1_000_000;
  const p = new PreparedProof<string>(60_000, () => now);
  p.start(key("100"), async () => "proof");
  await tick();
  now += 61_000;
  assert.equal(p.stateFor(key("100")), "idle");
  assert.equal(await p.take(key("100")), null);
});

test("same-key start does not restart a preparing proof", async () => {
  const p = new PreparedProof<string>();
  let calls = 0;
  const fn = async () => { calls++; return "proof"; };
  p.start(key("100"), fn);
  p.start(key("100"), fn);
  await tick();
  p.start(key("100"), fn); // already ready
  assert.equal(calls, 1);
});
