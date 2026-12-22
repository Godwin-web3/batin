// Elysium app-wiring e2e on TESTNET. MockUSDC (no value), unaudited.
// Proofs: (1) shield MockUSDC on Elysium via the app Add path equivalent
// (self-submit + solver ASP approve), (2) claim link created from Elysium
// claimed privately via solver relay, (3) Sei USDC link claimed privately
// on Elysium through the solver private-elysium quote (inventory model).
// Usage: SOLVER_WALLET_ENV=... FUNDER_SECRETS=... STATE_DIR=... node scripts/elysium-wiring.ts
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { hkdfSync, randomBytes } from "node:crypto";
import {
  createWalletClient, decodeEventLog, formatUnits, http, parseAbi, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  ATLANTIC_2, ASSET_USDC, BATIN_POOL_ABI, BatinWallet, DEPLOYMENT,
  ELYSIUM_TESTNET, ELYSIUM_TESTNET_DEPLOYMENT, SolverClient, callArgs,
  claimLinkPrivateElysiumViaSolver, deriveKeys, encodeAddress, generateSeed,
  parseLink, provedTxToJSON, publicClient, relayerSubmitter, type ProvedTx,
} from "../../sdk/src/index.ts";

const PORT = Number(process.env.SOLVER_PORT ?? "8791");
const SOLVER = `http://127.0.0.1:${PORT}`;
const LINK = 90_000n; // 0.09 USDC: leftover testnet USDC only (funder 0.097); e2e solver min lowered accordingly
const SHIELD = 500_000n; // 0.5 MockUSDC
const ELINK = 200_000n; // 0.2 MockUSDC link from Elysium
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const req = (n: string) => { const v = process.env[n]; if (!v) throw new Error(`set ${n}`); return v; };
const DIR = req("STATE_DIR");
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const load = (p: string, d: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
const secrets = load(`${DIR}/secrets.json`, {});
const state = load(`${DIR}/state.json`, { steps: {} });
secrets.senderSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.elysiumReceiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.hmacSecret ??= randomBytes(32).toString("hex");
writeFileSync(`${DIR}/secrets.json`, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const log = (step: string, data: Record<string, unknown> = {}) => {
  state.steps[step] = { at: new Date().toISOString(), ...data };
  writeFileSync(`${DIR}/state.json`, JSON.stringify(state, null, 2));
  console.log(JSON.stringify({ step, ...data }));
};
const entryOf = (seedHex: string) => privateKeyToAccount(("0x" + Buffer.from(
  hkdfSync("sha256", Buffer.from(seedHex, "hex"), Buffer.from("batin/app/v1/entry"), Buffer.from("evm:0"), 32),
).toString("hex")) as Hex);
const solverEnv = Object.fromEntries(readFileSync(req("SOLVER_WALLET_ENV"), "utf8").split("\n")
  .filter((l) => l.includes("=") && !l.startsWith("#"))
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const solverAccount = privateKeyToAccount(solverEnv.SOLVER_EVM_PRIVATE_KEY as Hex);
const funderEoa = entryOf(load(req("FUNDER_SECRETS"), {}).senderSeedHex);
const senderEoa = entryOf(secrets.senderSeedHex);

const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function mint(address,uint256)",
]);
const sei = publicClient(ATLANTIC_2.rpcUrls.default.http[0], ATLANTIC_2);
const ely = publicClient(ELYSIUM_TESTNET.rpcUrls.default.http[0], ELYSIUM_TESTNET);
if ((await sei.getChainId()) !== 1328 || (await ely.getChainId()) !== 99801) throw new Error("testnet only");
const seiWallet = (a: any) => createWalletClient({ account: a, chain: ATLANTIC_2, transport: http(ATLANTIC_2.rpcUrls.default.http[0]) });
const elyWallet = (a: any) => createWalletClient({ account: a, chain: ELYSIUM_TESTNET, transport: http(ELYSIUM_TESTNET.rpcUrls.default.http[0]) });
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const elyOpen = (seedHex: string) => new BatinWallet(deriveKeys(Buffer.from(seedHex, "hex")), {
  client: ely, prover, pool: ELYSIUM_TESTNET_DEPLOYMENT.pool, chainId: 99801n,
  fromBlock: ELYSIUM_TESTNET_DEPLOYMENT.deployBlock, allowOtherPool: true,
  useArchive: false, logChunk: 2000n,
});
log("balancesBefore", {
  funderSeiUsdc: formatUnits(await sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [funderEoa.address] }) as bigint, 6),
  solverElysiumHype: formatUnits(await ely.getBalance({ address: solverAccount.address }), 18),
  senderEntry: senderEoa.address, solver: solverAccount.address,
});

// ---- spawn solver (elysium-wiring code) with private-elysium + relay
const solverLog = openSync(`${DIR}/solver.log`, "a");
const child: ChildProcess = spawn("node", ["src/main.ts"], {
  cwd: new URL("../../solver/", import.meta.url).pathname,
  env: {
    ...process.env, ...solverEnv,
    SOLVER_HMAC_SECRET: secrets.hmacSecret, DEMO_MODE: "0", HOST: "127.0.0.1",
    PORT: String(PORT), PAYOUT_MODE: "evm", SEI_WATCHER: "sdk",
    PRIVATE_ELYSIUM: "1", ELYSIUM_RELAY: "1",
    LEDGER_PATH: `${DIR}/ledger.json`, SEI_CACHE_PATH: `${DIR}/pool-events.json`,
    MIN_CLAIM_USDC: "50000", MAX_CLAIM_USDC: "7000000",
  },
  stdio: ["ignore", solverLog, solverLog],
});
const stop = () => { try { child.kill("SIGTERM"); } catch {} };
process.on("exit", stop);
async function solverJson(path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(SOLVER + path, { ...init, headers: { "content-type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path} HTTP ${r.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}
for (let i = 0; ; i++) {
  try { const h = await solverJson("/health"); log("solverHealth", h); break; }
  catch (e) { if (i > 60) throw e; await sleep(1000); }
}
const relayInfo = await solverJson("/elysium-relay/info");
const relayer = relayInfo.relayer as Hex;
async function relaySubmit(tx: ProvedTx): Promise<Hex> {
  const { hash } = await solverJson("/elysium-relay/transact", { method: "POST", body: JSON.stringify(provedTxToJSON(tx)) });
  const rc = await ely.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`relay tx reverted: ${hash}`);
  return hash;
}

// ---- 1. shield 0.5 MockUSDC on Elysium (app Add path: mint top-up, approve,
//         self-submit shield from browser-wallet equivalent, ASP approve)
const senderEly = elyOpen(secrets.senderSeedHex);
await senderEly.sync();
log("senderElysiumBefore", { privateMockUsdc: formatUnits(senderEly.balance(2n), 6) });
if (!state.steps.shieldElysium) {
  const mock = ELYSIUM_TESTNET_DEPLOYMENT.usdc;
  const bal = await ely.readContract({ address: mock, abi: ERC20, functionName: "balanceOf", args: [solverAccount.address] }) as bigint;
  if (bal < SHIELD) {
    const h = await elyWallet(solverAccount).writeContract({ address: mock, abi: ERC20, functionName: "mint", args: [solverAccount.address, SHIELD - bal] });
    await ely.waitForTransactionReceipt({ hash: h, timeout: 120_000 });
    log("mintMock", { tx: h });
  }
  const tx = await senderEly.shield(2n, SHIELD);
  const allowance = await ely.readContract({ address: mock, abi: ERC20, functionName: "allowance", args: [solverAccount.address, ELYSIUM_TESTNET_DEPLOYMENT.pool] }) as bigint;
  if (allowance < SHIELD) {
    const h = await elyWallet(solverAccount).writeContract({ address: mock, abi: ERC20, functionName: "approve", args: [ELYSIUM_TESTNET_DEPLOYMENT.pool, SHIELD] });
    await ely.waitForTransactionReceipt({ hash: h, timeout: 120_000 });
    log("shieldApproveErc20", { tx: h });
  }
  const hash = await elyWallet(solverAccount).writeContract({
    address: ELYSIUM_TESTNET_DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "shield",
    args: callArgs(tx) as any, value: 0n,
  });
  const rc = await ely.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`shield reverted ${hash}`);
  let id = -1n;
  for (const l of rc.logs) {
    try { const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
      if (d.eventName === "DepositPending") id = d.args.id; } catch {}
  }
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  const approved = await solverJson("/elysium-relay/approve", {
    method: "POST",
    body: JSON.stringify({ id: id.toString(), commitments: [h32(tx.commitments[0]), h32(tx.commitments[1])] }),
  });
  await senderEly.sync();
  log("shieldElysium", { tx: hash, depositId: id.toString(), aspApproveTx: approved.hash, privateAfter: formatUnits(senderEly.balance(2n), 6) });
}

// ---- 2. claim link from Elysium, claimed privately by fresh wallet via relay
if (!state.steps.elysiumLinkClaim) {
  await senderEly.sync();
  const before = senderEly.balance(2n);
  const { link, tx } = await senderEly.createPaymentLink(2n, ELINK, relayer, "https://batin.online");
  const createHash = await relaySubmit(tx);
  const receiver = elyOpen(secrets.elysiumReceiverSeedHex);
  await receiver.sync();
  const rBefore = receiver.balance(2n);
  const res = await receiver.claim(link, async (t) => ({ hash: await relaySubmit(t) }), relayer);
  await receiver.sync(); await senderEly.sync();
  log("elysiumLinkClaim", {
    createTx: createHash, claimTx: res.hash, status: res.status,
    senderBefore: formatUnits(before, 6), senderAfter: formatUnits(senderEly.balance(2n), 6),
    receiverBefore: formatUnits(rBefore, 6), receiverAfter: formatUnits(receiver.balance(2n), 6),
  });
  if (res.status !== "claimed" || receiver.balance(2n) !== rBefore + ELINK) throw new Error("elysium link claim mismatch");
}

// ---- 3. Sei USDC link -> claim privately on Elysium via solver quote
const senderSei = new BatinWallet(deriveKeys(Buffer.from(secrets.senderSeedHex, "hex")), { client: sei, prover });
await senderSei.sync();
if (!secrets.seiLinkUrl) {
  for (const [label, addr] of [["funder", funderEoa.address], ["sender", senderEoa.address]] as const) {
    if ((await sei.getBalance({ address: addr })) < 10_000_000_000_000_000n) {
      const h = await seiWallet(solverAccount).sendTransaction({ to: addr, value: 10_000_000_000_000_000n });
      await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
      log("topUpSeiGas", { label, tx: h });
    }
  }
  const pub = await sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [senderEoa.address] }) as bigint;
  if (pub < LINK && senderSei.balance(ASSET_USDC) < LINK) {
    const h = await seiWallet(funderEoa).writeContract({
      address: DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer", args: [senderEoa.address, LINK - pub],
      gas: 150_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
    } as any);
    const rc = await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    if (rc.status !== "success") throw new Error(`fund sender reverted ${h}`);
    log("fundSenderSei", { tx: h });
  }
  // sponsor sender gas if needed
  if ((await sei.getBalance({ address: senderEoa.address })) < 1_000_000_000_000_000n) {
    const r = await fetch("https://batin.online/api/sponsor/v1/gas", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: senderEoa.address }),
    });
    log("sponsorSender", { http: r.status });
    for (let i = 0; i < 30 && (await sei.getBalance({ address: senderEoa.address })) < 1_000_000_000_000_000n; i++) await sleep(2000);
  }
  if (senderSei.balance(ASSET_USDC) < LINK) {
    await senderSei.sync();
    const tx = await senderSei.shield(ASSET_USDC, LINK);
    const allowance = await sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "allowance", args: [senderEoa.address, DEPLOYMENT.pool] }) as bigint;
    if (allowance < LINK) {
      const h = await seiWallet(senderEoa).writeContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "approve", args: [DEPLOYMENT.pool, LINK] });
      await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    }
    const hash = await seiWallet(senderEoa).writeContract({
      address: DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: 0n,
    });
    const rc = await sei.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (rc.status !== "success") throw new Error(`sei shield reverted ${hash}`);
    let id = -1n;
    for (const l of rc.logs) {
      try { const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
        if (d.eventName === "DepositPending") id = d.args.id; } catch {}
    }
    // ASP approve on Sei via production relay approve endpoint shape
    const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
    const r = await fetch("https://batin.online/api/relay/v1/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id.toString(), commitments: [h32(tx.commitments[0]), h32(tx.commitments[1])] }),
    });
    log("shieldSei", { tx: hash, depositId: id.toString(), approveHttp: r.status });
    await senderSei.sync();
  }
  const relayerInfo = await (await fetch("https://batin.online/api/relay/v1/info")).json() as any;
  const { url, tx } = await senderSei.createPaymentLink(ASSET_USDC, LINK, relayerInfo.relayer);
  const submit = relayerSubmitter("https://batin.online/api/relay");
  const { hash: createHash } = await submit(tx);
  await sei.waitForTransactionReceipt({ hash: createHash, timeout: 180_000 });
  secrets.seiLinkUrl = url;
  writeFileSync(`${DIR}/secrets.json`, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  log("seiLinkCreated", { tx: createHash, relayer: relayerInfo.relayer });
}
if (!state.steps.seiToElysiumClaim) {
  const receiverKeys = deriveKeys(Buffer.from(secrets.receiverSeedHex, "hex"));
  const receiverBatin = encodeAddress({ ownerPub: receiverKeys.ownerPub, viewPub: receiverKeys.viewPub });
  const receiverEly = elyOpen(secrets.receiverSeedHex);
  await receiverEly.sync();
  const rBefore = receiverEly.balance(2n);
  const client = new SolverClient(SOLVER);
  const chains = await client.listChains();
  log("solverChains", { chains: chains.map((c) => ({ id: c.chainId, privateElysiumAvailable: !!c.privateElysiumAvailable, enabled: c.enabled })) });
  const quote = await client.createPrivateElysiumQuote({ batinAddress: receiverBatin, amount: LINK });
  log("quote", { id: quote.id, fee: quote.fee.toString(), payout: quote.payoutAmount.toString(), disclosure: quote.trustDisclosure });
  const receiverSei = new BatinWallet(receiverKeys, { client: sei, prover });
  await receiverSei.sync();
  const relayerInfo = await (await fetch("https://batin.online/api/relay/v1/info")).json() as any;
  const submit = relayerSubmitter("https://batin.online/api/relay");
  const link = parseLink(secrets.seiLinkUrl);
  const { claim, quote: final } = await claimLinkPrivateElysiumViaSolver(
    client, receiverSei, link, quote, submit, { relayer: relayerInfo.relayer, timeoutMs: 5 * 60_000 },
  );
  await receiverEly.sync();
  log("seiToElysiumClaim", {
    claimTx: claim.hash, status: final.status, elysiumStage: final.elysium?.stage,
    shieldTx: final.elysium?.txs.shield, aspApproveTx: final.elysium?.txs.aspApprove,
    receiverBefore: formatUnits(rBefore, 6), receiverAfter: formatUnits(receiverEly.balance(2n), 6),
  });
  if (final.status !== "paid" || receiverEly.balance(2n) !== rBefore + LINK) throw new Error("sei->elysium claim mismatch");
}
log("done", { ok: true });
stop();
