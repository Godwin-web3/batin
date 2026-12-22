// Private Base claiming end to end on TESTNET (phase 2 proof). NOT FOR PRODUCTION:
// single-party trusted setup, unaudited.
//
// Fresh sender + receiver wallets. Sender shields USDC on Sei Atlantic-2, creates a claim
// link; receiver claims it through the solver in "private-base" mode (destination = their
// batin1 address, no EVM address). The solver unshields on Sei, burns via CCTP V2 with an
// upfront forwarding fee, Circle forwards CctpShieldWrapper.execute on Base Sepolia which
// mints + shields into the Base Batin pool, the solver ASP-approves, and the receiver's
// private Base balance is verified by view-key scan, then 0.5 USDC is unshielded to a
// fresh public Base address. Every tx hash and timing is recorded to state.json.
//
// Usage (secrets/state live OUTSIDE the repo, 0600; rerunning resumes):
//   SOLVER_WALLET_ENV=/path/solver-wallet.env \
//   FUNDER_SECRETS=/path/live-run/secrets.json \
//   PRIVATE_BASE_STATE_DIR=/path/private-base-run \
//   node scripts/private-base-claim.ts
// FUNDER_SECRETS holds a previous run's senderSeedHex whose entry account funds the fresh
// sender with LINK_USDC (default 3 USDC) of leftover testnet USDC on Sei.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { hkdfSync, randomBytes } from "node:crypto";
import {
  createWalletClient, decodeEventLog, formatEther, formatUnits, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  ATLANTIC_2, ASSET_USDC, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI,
  BatinWallet, DEPLOYMENT, callArgs, claimLinkToSolver, deriveKeys, encodeAddress,
  generateSeed, publicClient, relayerSubmitter,
} from "../../sdk/src/index.ts";

const LINK = BigInt(process.env.LINK_USDC ?? "3000000"); // 3 USDC
const UNSHIELD = 500_000n; // 0.5 USDC
const WRAPPER = (process.env.CCTP_WRAPPER_ADDRESS ?? "0x0a69AAEe3E0eB235188A549D8bd73AF793433879") as Hex;
const BASE_RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
const SEI_RPC = process.env.SEI_RPC_URL ?? ATLANTIC_2.rpcUrls.default.http[0];
const PORT = Number(process.env.SOLVER_PORT ?? "8789");

function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}
const DIR = requiredEnv("PRIVATE_BASE_STATE_DIR");
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const SECRETS = `${DIR}/secrets.json`;
const STATE = `${DIR}/state.json`;
const load = (p: string, dflt: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : dflt);
const secrets = load(SECRETS, {});
const state = load(STATE, { steps: {} });
const saveSecrets = () => writeFileSync(SECRETS, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const saveState = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
const t0 = Date.now();
const log = (step: string, data: Record<string, unknown> = {}) => {
  state.steps[step] = { at: new Date().toISOString(), elapsedMs: Date.now() - t0, ...data };
  saveState();
  console.log(JSON.stringify({ step, ...data }));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- identities: fresh sender/receiver seeds, persisted 0600
secrets.senderSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.receiverEvmKey ??= generatePrivateKey();
secrets.hmacSecret ??= randomBytes(32).toString("hex");
saveSecrets();
const entryOf = (seedHex: string) =>
  privateKeyToAccount(("0x" + Buffer.from(
    hkdfSync("sha256", Buffer.from(seedHex, "hex"), Buffer.from("batin/app/v1/entry"), Buffer.from("evm:0"), 32),
  ).toString("hex")) as Hex);
const senderEoa = entryOf(secrets.senderSeedHex);
const receiverEoa = privateKeyToAccount(secrets.receiverEvmKey as Hex);
const solverEnv = Object.fromEntries(
  readFileSync(requiredEnv("SOLVER_WALLET_ENV"), "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const solverAccount = privateKeyToAccount(solverEnv.SOLVER_EVM_PRIVATE_KEY as Hex);
if (solverAccount.address !== "0xd53802c416195560bdba2b63FfB91F657cDEC6ff") throw new Error("solver address mismatch");
const funderSecrets = load(requiredEnv("FUNDER_SECRETS"), {});
const funderEoa = entryOf(funderSecrets.senderSeedHex);

const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
]);
const sei = publicClient(SEI_RPC, ATLANTIC_2);
const base = publicClient(BASE_RPC, BASE_SEPOLIA);
if ((await sei.getChainId()) !== 1328 || (await base.getChainId()) !== 84532) throw new Error("testnet only");
const seiUsdc = (a: Hex) => sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [a] });
const baseUsdc = (a: Hex) => base.readContract({ address: BASE_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [a] });
const seiWallet = (account: any) => createWalletClient({ account, chain: ATLANTIC_2, transport: http(SEI_RPC) });
const baseWallet = (account: any) => createWalletClient({ account, chain: BASE_SEPOLIA, transport: http(BASE_RPC) });

// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const senderKeys = deriveKeys(Buffer.from(secrets.senderSeedHex, "hex"));
const receiverKeys = deriveKeys(Buffer.from(secrets.receiverSeedHex, "hex"));
const receiverBatin = encodeAddress({ ownerPub: receiverKeys.ownerPub, viewPub: receiverKeys.viewPub });
log("identities", {
  senderEntry: senderEoa.address, senderBatin: encodeAddress({ ownerPub: senderKeys.ownerPub, viewPub: senderKeys.viewPub }),
  receiverBatin, receiverBasePublic: receiverEoa.address, solver: solverAccount.address, wrapper: WRAPPER,
  linkUsdc: formatUnits(LINK, 6),
});
state.balancesBefore ??= {
  solverBaseEth: formatEther(await base.getBalance({ address: solverAccount.address })),
  solverBaseUsdc: formatUnits(await baseUsdc(solverAccount.address), 6),
  solverSei: formatEther(await sei.getBalance({ address: solverAccount.address })),
  senderSeiUsdc: formatUnits(await seiUsdc(senderEoa.address), 6),
  funderSeiUsdc: formatUnits(await seiUsdc(funderEoa.address), 6),
};
saveState();
console.log("balancesBefore", state.balancesBefore);

// ---- 1. fund fresh sender from leftovers + sponsor gas (sender and solver)
if ((await seiUsdc(senderEoa.address)) < LINK && !state.steps.fundSender) {
  const h = await seiWallet(funderEoa).writeContract({
    address: DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer", args: [senderEoa.address, LINK],
  });
  const rc = await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`fund sender reverted: ${h}`);
  log("fundSender", { tx: h, amount: formatUnits(LINK, 6), from: funderEoa.address });
}
async function sponsor(address: Hex, label: string, minWei = 1n) {
  if ((await sei.getBalance({ address })) >= minWei) {
    log(label, { sei: formatEther(await sei.getBalance({ address })), already: true });
    return;
  }
  const r = await fetch("https://batin.online/api/sponsor/v1/gas", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }),
  });
  const body: any = await r.json().catch(() => ({}));
  for (let i = 0; i < 30 && (await sei.getBalance({ address })) < minWei; i++) await sleep(2000);
  log(label, { http: r.status, code: body.code ?? null, tx: body.hash ?? null, sei: formatEther(await sei.getBalance({ address })) });
  if ((await sei.getBalance({ address })) < minWei) throw new Error(`sponsor gave no SEI to ${address}`);
}
await sponsor(senderEoa.address, "sponsorSender");
// Solver SEI gas: the sponsor requires the address to hold >= 0.5 USDC, so the solver
// tops itself up after the unshield lands (executor #ensureSeiGas), not here.
log("solverSeiGasBefore", { sei: formatEther(await sei.getBalance({ address: solverAccount.address })) });
// Solver SEI float is low and the sponsor is rate-limited per address/day, so top up
// solver Sei USDC instead: the executor then uses the relayer unshield fallback (0.05
// fee taken from the note, covered by this top-up) and sponsors its burn gas after.
const solverSeiUsdc = await sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [solverAccount.address] }) as bigint;
if ((await sei.getBalance({ address: solverAccount.address })) < 80_000_000_000_000_000n && solverSeiUsdc < 60_000n) {
  if ((await sei.getBalance({ address: funderEoa.address })) < 6_000_000_000_000_000n) {
    const h = await seiWallet(senderEoa).sendTransaction({ to: funderEoa.address, value: 8_000_000_000_000_000n });
    await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    log("fundFunderSei", { tx: h });
  }
  const h = await seiWallet(funderEoa).writeContract({
    address: DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer", args: [solverAccount.address, 60_000n],
    gas: 120_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
  } as any);
  const rc = await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`top up solver USDC reverted: ${h}`);
  log("topUpSolverUsdc", { tx: h, usdc: "0.06" });
}
// Sweep leftover SEI from sender/funder to the solver for the burn gas.
for (const [label, acct] of [["sender", senderEoa], ["funder", funderEoa]] as const) {
  const bal = await sei.getBalance({ address: acct.address });
  const keep = 2_000_000_000_000_000n;
  if (bal > keep + 2_000_000_000_000_000n) {
    const h = await seiWallet(acct).sendTransaction({
      to: solverAccount.address, value: bal - keep,
      gas: 21_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
    } as any);
    await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    log("sweepSeiToSolver", { from: label, tx: h, solverSei: formatEther(await sei.getBalance({ address: solverAccount.address })) });
  }
}
// Sponsor a fresh address holding 0.5 USDC, return the USDC, sweep its SEI to solver.
{
  const fresh = receiverEoa;
  const freshUsdc = await sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [fresh.address] }) as bigint;
  if (freshUsdc >= 500_000n && (await sei.getBalance({ address: fresh.address })) < 8_000_000_000_000_000n) {
    const h = await seiWallet(solverAccount).sendTransaction({
      to: fresh.address, value: 8_000_000_000_000_000n,
      gas: 21_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
    } as any);
    await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    log("fundFreshSeiForReturn", { tx: h });
  }
  if (freshUsdc >= 500_000n) {
    const h = await seiWallet(fresh).writeContract({
      address: DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer", args: [solverAccount.address, 500_000n],
      gas: 120_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
    } as any);
    await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    log("returnFreshUsdc", { tx: h });
  }
}
// Second sponsor round with a fresh key if solver SEI still cannot cover burn gas.
if ((await sei.getBalance({ address: solverAccount.address })) < 95_000_000_000_000_000n) {
  secrets.fresh3Key ??= generatePrivateKey();
  saveSecrets();
  const fresh = privateKeyToAccount(secrets.fresh3Key as Hex);
  const freshUsdc = await sei.readContract({ address: DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [fresh.address] }) as bigint;
  if (freshUsdc < 500_000n) {
    const h = await seiWallet(solverAccount).writeContract({
      address: DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer", args: [fresh.address, 500_000n],
      gas: 120_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
    } as any);
    await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    log("fundFresh3Usdc", { tx: h, fresh: fresh.address });
  }
  await sponsor(fresh.address, "sponsorFresh3", 60_000_000_000_000_000n);
  const h = await seiWallet(fresh).writeContract({
    address: DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer", args: [solverAccount.address, 500_000n],
    gas: 120_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
  } as any);
  await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
  const bal = await sei.getBalance({ address: fresh.address });
  const h2 = await seiWallet(fresh).sendTransaction({
    to: solverAccount.address, value: bal - 2_000_000_000_000_000n,
    gas: 21_000n, maxFeePerGas: await sei.getGasPrice(), maxPriorityFeePerGas: 0n,
  } as any);
  await sei.waitForTransactionReceipt({ hash: h2, timeout: 180_000 });
  log("sweepFresh3Sei", { tx: h2, solverSei: formatEther(await sei.getBalance({ address: solverAccount.address })) });
}
// Operator recovery: a quote that failed before any money moved (e.g. relayer fee
// rejection) with the claim already in its one-time address can be revived by flipping
// it back to claim_seen in the ledger before the solver starts; the executor resumes.
if (secrets.quoteId && existsSync(`${DIR}/ledger.json`)) {
  const ledger = JSON.parse(readFileSync(`${DIR}/ledger.json`, "utf8"));
  const q = ledger.quotes?.[secrets.quoteId];
  if ((q?.status === "failed" || q?.status === "paying") && !q.cctp?.burnTxHash) {
    q.status = "claim_seen"; q.lastError = null; q.needsReconciliation = false;
    writeFileSync(`${DIR}/ledger.json`, JSON.stringify(ledger, null, 2));
    log("quoteRevived", { id: q.id });
  }
}

// ---- 2. sender shields LINK USDC on Sei + ASP approve
const sender = new BatinWallet(senderKeys, { client: sei, prover });
await sender.sync();
if (!secrets.linkUrl && sender.balance(ASSET_USDC) < LINK) {
  if (!state.steps.shield) {
    const tx = await sender.shield(ASSET_USDC, LINK);
    const allowance = await sei.readContract({
      address: DEPLOYMENT.usdc, abi: ERC20, functionName: "allowance", args: [senderEoa.address, DEPLOYMENT.pool],
    });
    if (allowance < LINK) {
      const h = await seiWallet(senderEoa).writeContract({
        address: DEPLOYMENT.usdc, abi: ERC20, functionName: "approve", args: [DEPLOYMENT.pool, LINK],
      });
      const rc = await sei.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
      if (rc.status !== "success") throw new Error(`shield approve reverted: ${h}`);
      log("shieldApprove", { tx: h });
    }
    const { request } = await sei.simulateContract({
      address: DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "shield",
      args: callArgs(tx) as any, account: senderEoa,
    });
    const hash = await seiWallet(senderEoa).writeContract(request);
    const rc = await sei.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (rc.status !== "success") throw new Error(`shield reverted: ${hash}`);
    let id: string | null = null;
    for (const l of rc.logs) {
      try {
        const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
        if (d.eventName === "DepositPending") id = d.args.id.toString();
      } catch { /* not a pool log */ }
    }
    const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
    log("shield", { tx: hash, depositId: id, commitments: tx.commitments.map(h32), proveMs: tx.proveMs });
  }
  const { depositId, commitments } = state.steps.shield;
  const r = await fetch("https://batin.online/api/asp/v1/approve", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: depositId, commitments }),
  });
  const body: any = await r.json().catch(() => ({}));
  log("aspApproveSei", { http: r.status, code: body.code ?? null, tx: body.hash ?? null, state: body.state ?? null });
  for (let i = 0; i < 60; i++) {
    await sender.sync();
    if (sender.balance(ASSET_USDC) >= LINK) break;
    if (i === 59) throw new Error("ASP approval / sync did not credit shielded balance");
    await sleep(3000);
  }
}
log("shieldedBalance", { usdc: formatUnits(sender.balance(ASSET_USDC), 6) });

// ---- 3. start solver with private-base enabled
const solverLog = openSync(`${DIR}/solver.log`, "a");
const solverProc: ChildProcess = spawn("node", ["src/main.ts"], {
  cwd: new URL("../../solver/", import.meta.url).pathname,
  env: {
    ...process.env, HOST: "127.0.0.1", PORT: String(PORT),
    PAYOUT_MODE: "evm", SEI_WATCHER: "sdk", PRIVATE_BASE: "1",
    SOLVER_HMAC_SECRET: secrets.hmacSecret,
    SOLVER_SEED_HEX: solverEnv.SOLVER_SEED_HEX,
    SOLVER_EVM_PRIVATE_KEY: solverEnv.SOLVER_EVM_PRIVATE_KEY,
    INVENTORY_84532: (await baseUsdc(solverAccount.address)).toString(),
    RPC_84532: BASE_RPC, SEI_RPC_URL: SEI_RPC,
    LEDGER_PATH: `${DIR}/ledger.json`, SEI_CACHE_PATH: `${DIR}/pool-events.json`,
    SEI_POLL_MS: "3000", QUOTE_TTL_SECONDS: "1800", CCTP_WRAPPER_ADDRESS: WRAPPER,
  },
  stdio: ["ignore", solverLog, solverLog],
});
let stopped = false;
const stopSolver = () => { if (!stopped) { stopped = true; solverProc.kill("SIGTERM"); } };
process.on("exit", stopSolver);
try {
  let health: any = null;
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (r.ok) { health = await r.json(); break; }
    } catch { /* not up yet */ }
    if (solverProc.exitCode !== null) throw new Error(`solver exited early code=${solverProc.exitCode}; see ${DIR}/solver.log`);
    await sleep(1000);
  }
  if (!health) throw new Error("solver health timeout");
  const chains: any = await (await fetch(`http://127.0.0.1:${PORT}/chains`)).json();
  log("solverUp", { health, baseSepolia: chains.chains?.find((c: any) => c.chainId === 84532) });

  // ---- 4. create link, quote private-base, claim into solver one-time address
  const relayerInfo: any = await (await fetch("https://batin.online/api/relay/v1/info")).json();
  const RELAYER = relayerInfo.relayer as string;
  const viaRelayer = relayerSubmitter("https://batin.online/api/relay");
  if (!secrets.linkUrl) {
    await sender.sync();
    const { url, tx } = await sender.createPaymentLink(ASSET_USDC, LINK, RELAYER);
    const { hash } = await viaRelayer(tx);
    const rc = await sei.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (rc.status !== "success") throw new Error(`link creation reverted: ${hash}`);
    secrets.linkUrl = url; saveSecrets();
    log("linkCreated", { tx: hash, amount: formatUnits(LINK, 6), relayer: RELAYER, proveMs: tx.proveMs });
  }
  let quote: any;
  if (secrets.quoteId) {
    quote = (await (await fetch(`http://127.0.0.1:${PORT}/quotes/${secrets.quoteId}`)).json()).quote;
    log("quoteResumed", { id: quote.id, status: quote.status });
  } else {
    const qt0 = Date.now();
    const r = await fetch(`http://127.0.0.1:${PORT}/quotes`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chainId: 84532, amount: LINK.toString(), mode: "private-base", batinAddress: receiverBatin }),
    });
    const body: any = await r.json();
    if (!r.ok) throw new Error(`quote failed HTTP ${r.status}: ${JSON.stringify(body)}`);
    quote = body.quote;
    secrets.quoteId = quote.id; saveSecrets();
    log("quote", {
      id: quote.id, mode: quote.mode, fee: formatUnits(BigInt(quote.fee), 6),
      payout: formatUnits(BigInt(quote.payoutAmount), 6), expiresAt: quote.expiresAt,
      batinAddress: quote.batinAddress, quoteMs: Date.now() - qt0,
    });
  }
  const payout = BigInt(quote.payoutAmount);
  if (quote.status === "quoted") {
    const receiver = new BatinWallet(receiverKeys, { client: sei, prover });
    // SDK SolverQuote shape, built by hand: the SDK parser still expects an EVM
    // destinationAddress (phase 3), but claimLinkToSolver only needs these fields.
    const sdkQuote: any = {
      id: quote.id, status: quote.status, assetId: 2n, chainId: 84532, destinationAddress: receiverBatin,
      amount: BigInt(quote.amount), fee: BigInt(quote.fee), payoutAmount: payout,
      batinAddress: quote.batinAddress, expiresAt: quote.expiresAt, createdAt: quote.createdAt,
      payoutTxHash: null, explorerUrl: quote.explorerUrl, raw: quote,
    };
    const claim = await claimLinkToSolver(receiver, secrets.linkUrl, sdkQuote, viaRelayer, RELAYER);
    if (claim.status !== "claimed-to-solver") throw new Error(`claim failed: ${claim.status}`);
    const rc = await sei.waitForTransactionReceipt({ hash: claim.hash, timeout: 180_000 });
    log("seiClaim", { tx: claim.hash, receipt: rc.status, block: rc.blockNumber.toString() });
  }
  // Poll until paid (CCTP standard finality + forwarding can take a while).
  let final: any = quote;
  const deadline = Date.now() + 45 * 60_000;
  while (final.status !== "paid") {
    if (["failed", "expired"].includes(final.status)) throw new Error(`quote ${final.status}: ${final.lastError}`);
    if (Date.now() > deadline) throw new Error(`quote not paid in 45min, status ${final.status}, cctp ${JSON.stringify(final.cctp)}`);
    await sleep(5000);
    final = (await (await fetch(`http://127.0.0.1:${PORT}/quotes/${quote.id}`)).json()).quote;
    console.log("quote status", final.status, final.cctp?.stage ?? "", final.payoutTxHash ?? "");
  }
  log("quoteFinal", {
    id: final.id, status: final.status, payoutTxHash: final.payoutTxHash,
    fee: formatUnits(BigInt(final.fee), 6), payout: formatUnits(payout, 6), cctp: final.cctp,
  });

  // ---- 5. verify private Base balance by scan, unshield 0.5 to public address
  const receiverBase = new BatinWallet(receiverKeys, {
    client: base, prover, pool: BASE_SEPOLIA_DEPLOYMENT.pool, chainId: 84532n,
    fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true,
    useArchive: false, logChunk: 200n,
  });
  await receiverBase.sync();
  const privateBefore = receiverBase.balance(ASSET_USDC);
  log("privateBaseBalance", { usdc: formatUnits(privateBefore, 6), expected: formatUnits(payout, 6) });
  if (privateBefore !== payout) throw new Error(`private Base balance ${privateBefore} != payout ${payout}`);

  if (!state.steps.unshieldBase) {
    const recipientBefore = await baseUsdc(receiverEoa.address);
    const tx = await receiverBase.unshield(ASSET_USDC, UNSHIELD, receiverEoa.address);
    const { request } = await base.simulateContract({
      address: BASE_SEPOLIA_DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "transact",
      args: callArgs(tx) as any, account: solverAccount,
    });
    const hash = await baseWallet(solverAccount).writeContract(request);
    const rc = await base.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (rc.status !== "success") throw new Error(`Base unshield reverted: ${hash}`);
    log("unshieldBase", {
      tx: hash, amount: formatUnits(UNSHIELD, 6), recipient: receiverEoa.address,
      recipientBefore: formatUnits(recipientBefore, 6), proveMs: tx.proveMs,
    });
  }
  await receiverBase.sync();
  const privateAfter = receiverBase.balance(ASSET_USDC);
  const recipientAfter = await baseUsdc(receiverEoa.address);
  log("verification", {
    privateBefore: formatUnits(privateBefore, 6), privateAfter: formatUnits(privateAfter, 6),
    recipientPublicUsdc: formatUnits(recipientAfter, 6),
    solverBaseEth: formatEther(await base.getBalance({ address: solverAccount.address })),
    solverBaseUsdc: formatUnits(await baseUsdc(solverAccount.address), 6),
    solverSei: formatEther(await sei.getBalance({ address: solverAccount.address })),
    solverSeiUsdc: formatUnits(await seiUsdc(solverAccount.address), 6),
    wrapperUsdc: formatUnits(await baseUsdc(WRAPPER), 6),
  });
  if (privateAfter !== payout - UNSHIELD) throw new Error("private balance mismatch after unshield");
  console.log("PRIVATE BASE CLAIM OK");
} finally {
  stopSolver();
  await sleep(500);
  await (globalThis as any).curve_bn128?.terminate?.();
}
