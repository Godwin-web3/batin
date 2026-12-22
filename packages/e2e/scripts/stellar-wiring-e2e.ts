// Stellar wiring E2E on TESTNET via the live app solver (127.0.0.1:8787):
// (i) Sei USDC link claimed privately on Stellar (solver private-stellar
// quote, CCTP, split relayer/ASP keys), receiver balance verified by scan;
// (ii) s1 claim link created from Stellar balance (sponsored stellar-relay)
// and claimed privately by a fresh wallet; (iii) Add shield of XLM from a
// seed-derived Stellar deposit account + ASP approve via stellar-relay.
// Secrets/state outside repo (STELLAR_WIRING_STATE_DIR, 0600), resumable.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import * as snarkjs from "snarkjs";
import {
  ATLANTIC_2, ASSET_USDC, BatinStellarWallet, BatinWallet, SolverClient,
  claimLinkPrivateStellarViaSolver, deriveKeys, deriveStellarDepositKeypair,
  encodeAddress, generateSeed, publicClient, relayerSubmitter,
} from "../../sdk/src/index.ts";

const DIR = process.env.STELLAR_WIRING_STATE_DIR;
if (!DIR) throw new Error("set STELLAR_WIRING_STATE_DIR");
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const SOLVER = process.env.SOLVER_URL ?? "http://127.0.0.1:8787";
const LINK = 500_000n; // 0.5 USDC Sei (6dp)
const S1 = 2_000_000n; // 0.2 USDC Stellar (7dp)
const load = (p: string, d: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
const secrets = load(`${DIR}/secrets.json`, {});
const state = load(`${DIR}/state.json`, { steps: {} });
const saveSecrets = () => writeFileSync(`${DIR}/secrets.json`, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const saveState = () => writeFileSync(`${DIR}/state.json`, JSON.stringify(state, null, 2));
const log = (step: string, data: Record<string, unknown> = {}) => {
  state.steps[step] = { at: new Date().toISOString(), ...data }; saveState();
  console.log(JSON.stringify({ step, ...data }));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.receiver2SeedHex ??= Buffer.from(generateSeed()).toString("hex");
saveSecrets();
const funder = load(process.env.FUNDER_SECRETS ?? "", {});
if (!funder.senderSeedHex) throw new Error("FUNDER_SECRETS with senderSeedHex (shielded Sei USDC) required");
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const sei = publicClient("https://evm-rpc-testnet.sei-apis.com", ATLANTIC_2);
const senderKeys = deriveKeys(Buffer.from(funder.senderSeedHex, "hex"));
const receiverKeys = deriveKeys(Buffer.from(secrets.receiverSeedHex, "hex"));
const receiver2Keys = deriveKeys(Buffer.from(secrets.receiver2SeedHex, "hex"));
const receiverBatin = encodeAddress({ ownerPub: receiverKeys.ownerPub, viewPub: receiverKeys.viewPub });
const solverEvm = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff";
const relayerInfo: any = await (await fetch("https://batin.online/api/relay/v1/info")).json();
const RELAYER = relayerInfo.relayer as string;
const viaRelayer = relayerSubmitter("https://batin.online/api/relay");
const health: any = await (await fetch(`${SOLVER}/health`)).json();
const relayInfo: any = await (await fetch(`${SOLVER}/stellar-relay/info`)).json();
log("identities", { receiverBatin, health: { privateStellarAvailable: health.privateStellarAvailable, stellarRelayAvailable: health.stellarRelayAvailable }, relayInfo: { relayer: relayInfo.relayer, aspPoster: relayInfo.aspPoster, pool: relayInfo.pool } });
if (!health.privateStellarAvailable || !health.stellarRelayAvailable) throw new Error("solver stellar not available");

const sender = new BatinWallet(senderKeys, { client: sei, prover });
await sender.sync();
log("senderShielded", { seiUsdc: sender.balance(ASSET_USDC).toString() });

// Top solver Sei USDC so relayer-unshield fallback + burn is covered.
if (!state.steps.topUpSolver) {
  const tx = await sender.unshield(ASSET_USDC, 100_000n, solverEvm as never, 50_000n, RELAYER as never);
  const { hash } = await viaRelayer(tx);
  const rc = await sei.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`topup unshield reverted ${hash}`);
  log("topUpSolver", { tx: hash, amount: "0.1", fee: "0.05" });
  await sender.sync();
}

// (i) link + private-stellar quote + claim
if (!secrets.linkUrl) {
  await sender.sync();
  const { url, tx } = await sender.createPaymentLink(ASSET_USDC, LINK, RELAYER as never);
  const { hash } = await viaRelayer(tx);
  const rc = await sei.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`link creation reverted ${hash}`);
  secrets.linkUrl = url; saveSecrets();
  log("linkCreated", { tx: hash, amount: LINK.toString() });
}
const solver = new SolverClient(SOLVER);
let quote: any;
if (secrets.quoteId) {
  quote = await solver.getQuote(secrets.quoteId);
  log("quoteResumed", { id: quote.id, status: quote.status, stage: quote.stellar?.stage });
} else {
  quote = await solver.createPrivateStellarQuote({ batinAddress: receiverBatin, amount: LINK });
  secrets.quoteId = quote.id; saveSecrets();
  log("quote", { id: quote.id, fee: quote.fee.toString(), payoutAmount7: quote.payoutAmount7?.toString(), commitment0: quote.commitment0, expiresAt: quote.expiresAt, trustDisclosure: quote.trustDisclosure });
}
if (quote.status !== "paid" && (quote.status === "paying" || quote.status === "claim_seen")) {
  const final = await solver.pollQuote(quote.id, { timeoutMs: 15 * 60_000, intervalMs: 4000,
    onUpdate: (q) => console.log(JSON.stringify({ poll: q.status, stage: q.stellar?.stage })) });
  log("claimSeiToStellarResumed", { quoteStatus: final.status, stage: final.stellar?.stage, txs: final.stellar?.txs, depositId: final.stellar?.depositId });
  if (final.status !== "paid") throw new Error(`quote ended ${final.status}`);
  quote = final;
} else if (quote.status !== "paid") {
  const receiver = new BatinWallet(receiverKeys, { client: sei, prover });
  const { claim, quote: final } = await claimLinkPrivateStellarViaSolver(
    solver, receiver, secrets.linkUrl, quote, viaRelayer,
    { relayer: RELAYER as never, timeoutMs: 15 * 60_000, intervalMs: 4000,
      onUpdate: (q) => console.log(JSON.stringify({ poll: q.status, stage: q.stellar?.stage })) },
  );
  log("claimSeiToStellar", {
    claimStatus: claim.status, seiClaimTx: claim.status === "claimed-to-solver" ? claim.hash : null,
    quoteStatus: final.status, stage: final.stellar?.stage, txs: final.stellar?.txs,
    depositId: final.stellar?.depositId, payoutAmount7: final.payoutAmount7?.toString(),
  });
  if (final.status !== "paid") throw new Error(`quote ended ${final.status}`);
  quote = final;
}
const sponsored = async (txJson: unknown) => {
  const r = await fetch(`${SOLVER}/stellar-relay/transact`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(txJson),
  });
  const body: any = await r.json().catch(() => ({}));
  if (!r.ok || !body.hash) throw new Error(`stellar-relay transact failed: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
};
const stellarWallet = (keys: typeof receiverKeys) => new BatinStellarWallet(keys, {
  prover, viewSource: relayInfo.relayer, submitter: sponsored,
});
const receiverStellar = stellarWallet(receiverKeys);
await receiverStellar.sync();
log("receiverStellarBalance", { usdc7: receiverStellar.balance(2n).toString(), leaves: receiverStellar.state?.leaves.length });
if (receiverStellar.balance(2n) < S1) throw new Error("receiver Stellar balance too low for s1 link");

// (ii) s1 link from Stellar, claimed by fresh wallet
if (!secrets.s1Url) {
  const r = await receiverStellar.createClaimLink(2n, S1, { origin: "https://batin-preview.example", relayer: relayInfo.relayer });
  secrets.s1Url = r.url; saveSecrets();
  log("s1LinkCreated", { tx: r.hash, ledger: r.ledger, amount7: S1.toString(), leafIndex: r.leafIndex });
}
const receiver2Stellar = stellarWallet(receiver2Keys);
await receiver2Stellar.sync();
const before2 = receiver2Stellar.balance(2n);
if (!state.steps.s1Claimed) {
  const r = await receiver2Stellar.claim(secrets.s1Url, { relayer: relayInfo.relayer });
  log("s1Claimed", { status: r.status, tx: r.status === "claimed" ? r.hash : null, ledger: r.status === "claimed" ? r.ledger : null });
  if (r.status !== "claimed") throw new Error(`s1 claim ${r.status}`);
}
await receiver2Stellar.sync();
log("receiver2StellarBalance", { before7: before2.toString(), after7: receiver2Stellar.balance(2n).toString(), leaves: receiver2Stellar.state?.leaves.length });

// (iii) Add shield XLM from seed-derived deposit account + ASP approve endpoint
if (!state.steps.shieldXlm) {
  const kp = deriveStellarDepositKeypair(Buffer.from(secrets.receiver2SeedHex, "hex"));
  const addr = kp.publicKey();
  let acct = await fetch(`https://horizon-testnet.stellar.org/accounts/${addr}`);
  if (!acct.ok) {
    await fetch(`https://friendbot.stellar.org/?addr=${addr}`);
    for (let i = 0; i < 15 && !acct.ok; i++) { await sleep(2000); acct = await fetch(`https://horizon-testnet.stellar.org/accounts/${addr}`); }
  }
  log("depositAccount", { address: addr, exists: acct.ok });
  const w = new BatinStellarWallet(receiver2Keys, { prover, viewSource: addr });
  await w.sync();
  const r = await w.shield(1n, 5_000_000n, { signer: kp }); // 0.5 XLM
  log("shieldXlm", { tx: r.hash, depositId: r.depositId?.toString(), pending: r.pending });
  const resp = await fetch(`${SOLVER}/stellar-relay/approve`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: r.depositId?.toString(), commitments: r.commitments.map(String) }),
  });
  const body: any = await resp.json().catch(() => ({}));
  log("shieldXlmApprove", { http: resp.status, hash: body.hash ?? null, alreadyApproved: body.alreadyApproved ?? null });
  if (!resp.ok) throw new Error(`approve failed ${JSON.stringify(body).slice(0, 200)}`);
  await w.sync();
  log("receiver2AfterShield", { xlm7: w.balance(1n).toString(), usdc7: w.balance(2n).toString(), leaves: w.state?.leaves.length });
}
console.log("STELLAR WIRING E2E OK");
