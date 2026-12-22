// Stellar testnet -> Base Sepolia PRIVATE claim end to end on TESTNET.
// NOT FOR PRODUCTION: single-party trusted setup, unaudited.
//
// Proves the multi-source CctpShieldWrapper (source domains Sei 16 + Stellar 27):
// a Stellar CCTP burn whose hookData carries the batin-shield frame (Groth16 shield
// proof to a fresh receiver batin1 address) is self-relayed into wrapper.execute on
// Base Sepolia, which mints + shields atomically into the Base Batin pool. The solver
// ASP-approves, the receiver's private Base balance is verified by view-key scan, and
// 0.1 USDC is unshielded to a fresh public address to prove the note is spendable.
//
// Trust, honestly: Circle Forwarding from Stellar is unverified, so the solver
// self-relays execute() (pays Base gas; the attestation authorizes the mint, the
// caller cannot redirect it — mintRecipient/destinationCaller are pinned to the
// wrapper in the attested message). Before the burn, the Stellar relayer holds the
// USDC publicly (funding leg below); privacy starts at the Base pool shield. Circle
// and both chains see amount + timing; the commitment hides the receiver.
//
// Funding leg: the Stellar relayer test account held 0 USDC, so the solver first
// burns 0.5 USDC Base Sepolia -> Stellar (CctpForwarder mint_and_forward to the
// relayer). That leg only stocks the relayer; the proved claim leg is the return
// Stellar burn -> private Base shield. Fees: Iris minimumFee 0 bps at finality 2000
// both ways when checked 2026-12-15; the script refuses if a fee appears (maxFee=0).
//
// Usage (secrets/state live OUTSIDE the repo, 0600; rerunning resumes):
//   CONFIRM_LIVE_STELLAR_BASE=1 \
//   SOLVER_WALLET_ENV=/path/solver-wallet.env \
//   STELLAR_BASE_STATE_DIR=/path/stellar-base-run \
//   STELLAR_SPIKE_DIR=$HOME/workspace/projects/batin-stellar-spike \
//   node scripts/stellar-to-base-private.ts
// The Stellar relayer keypair is loaded by the spike helper (0600 files there).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createWalletClient, decodeEventLog, formatUnits, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  ASSET_USDC, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI, BatinWallet,
  PoolEventCache, callArgs, decodeAddress, deriveKeys, encodeAddress, generateSeed,
  publicClient,
} from "../../sdk/src/index.ts";
import { buildHookData, shieldPayloadFromProvedTx, WRAPPER_ABI } from "../../solver/src/cctp.ts";
import { approveBaseSepoliaDeposits } from "../../solver/src/aspApprove.ts";

if (process.env.CONFIRM_LIVE_STELLAR_BASE !== "1")
  throw new Error("refusing live run without CONFIRM_LIVE_STELLAR_BASE=1");
const AMOUNT6 = BigInt(process.env.AMOUNT_USDC6 ?? "500000"); // 0.5 USDC
const AMOUNT7 = AMOUNT6 * 10n;
const UNSHIELD6 = 100_000n; // 0.1 USDC spendability check
const WRAPPER = (process.env.CCTP_WRAPPER_ADDRESS ??
  "0x0a69AAEe3E0eB235188A549D8bd73AF793433879") as Hex; // multi-source, deployments/base-sepolia.json
const BASE_RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
const IRIS = process.env.IRIS_URL ?? "https://iris-api-sandbox.circle.com";
const TOKEN_MESSENGER_V2 = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA" as Hex;

const requiredEnv = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`set ${n}`);
  return v;
};
const DIR = requiredEnv("STELLAR_BASE_STATE_DIR");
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

// Stellar spike helpers (plain .mjs; @stellar/stellar-sdk resolves from the spike tree).
const SPIKE = process.env.STELLAR_SPIKE_DIR ?? `${process.env.HOME}/workspace/projects/batin-stellar-spike`;
const stellar: any = await import(`${SPIKE}/e2e/src/stellar.mjs`);
const cctpStellar: any = await import(`${SPIKE}/cctp/cctp-stellar.mjs`);
const outbound: any = await import(`${SPIKE}/route/src/outbound.mjs`);
const { soroban, horizon } = stellar.makeServers();
const { kp: relayerKp } = stellar.loadKeypair(`${SPIKE}/route/.state/relayer-keypair.json`);
const relayer = relayerKp.publicKey();

// ---- identities: fresh receiver + prover ("me", zero padding output) seeds, 0600
secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.proverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.receiverEvmKey ??= generatePrivateKey();
saveSecrets();
const receiverKeys = deriveKeys(Buffer.from(secrets.receiverSeedHex, "hex"));
const proverKeys = deriveKeys(Buffer.from(secrets.proverSeedHex, "hex"));
const receiverBatin = encodeAddress({ ownerPub: receiverKeys.ownerPub, viewPub: receiverKeys.viewPub });
const receiverEoa = privateKeyToAccount(secrets.receiverEvmKey as Hex);

const solverEnv = Object.fromEntries(
  readFileSync(requiredEnv("SOLVER_WALLET_ENV"), "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const solver = privateKeyToAccount(solverEnv.SOLVER_EVM_PRIVATE_KEY as Hex);
if (solver.address !== "0xd53802c416195560bdba2b63FfB91F657cDEC6ff") throw new Error("solver address mismatch");

const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
]);
const MESSENGER = parseAbi([
  "function depositForBurnWithHook(uint256,uint32,bytes32,address,bytes32,uint256,uint32,bytes)",
]);
const base = publicClient(BASE_RPC, BASE_SEPOLIA);
if ((await base.getChainId()) !== 84532) throw new Error("Base Sepolia testnet only");
const baseWallet = createWalletClient({ account: solver, chain: BASE_SEPOLIA, transport: http(BASE_RPC) });
const baseUsdc = (a: Hex) =>
  base.readContract({ address: BASE_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>;

// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const baseCache = new PoolEventCache(BASE_SEPOLIA_DEPLOYMENT.pool, BASE_SEPOLIA_DEPLOYMENT.deployBlock);
const mkBaseWallet = (keys: typeof receiverKeys) => new BatinWallet(keys, {
  client: base, prover, cache: baseCache, pool: BASE_SEPOLIA_DEPLOYMENT.pool,
  chainId: BASE_SEPOLIA_DEPLOYMENT.chainId, fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock,
  allowOtherPool: true, useArchive: false, logChunk: 200n,
});

async function irisAttestation(sourceDomain: number, burnTxHash: string) {
  for (let i = 0; i < 360; i++) { // finality 2000 from Base waits on L1 finalization
    const r = await fetch(`${IRIS}/v2/messages/${sourceDomain}?transactionHash=${burnTxHash}`).catch(() => null);
    const j: any = r?.ok ? await r.json().catch(() => null) : null;
    const m = j?.messages?.[0];
    if (m?.status === "complete" && m.attestation && m.attestation !== "PENDING")
      return { message: m.message as Hex, attestation: m.attestation as Hex };
    if (i % 6 === 0) console.log(`iris domain ${sourceDomain}: ${m?.status ?? "pending"}`);
    await sleep(5000);
  }
  throw new Error(`Iris attestation timeout for ${burnTxHash}; rerun to resume`);
}

log("identities", {
  receiverBatin, receiverBasePublic: receiverEoa.address, solver: solver.address,
  stellarRelayer: relayer, wrapper: WRAPPER, pool: BASE_SEPOLIA_DEPLOYMENT.pool,
  amountUsdc: formatUnits(AMOUNT6, 6),
  solverBaseUsdc: formatUnits(await baseUsdc(solver.address), 6),
  relayerStellarUsdc: stellar.fmtUsdc(await stellar.usdcBalance7(horizon, relayer)),
});

// ---- 1. funding leg (only if relayer is short): Base burn -> Stellar mint_and_forward
if (!state.steps.fundStellar) {
  const bal7: bigint = await stellar.usdcBalance7(horizon, relayer);
  if (bal7 >= AMOUNT7 && !state.steps.fundBurn) {
    log("fundStellar", { skipped: true, relayerUsdc7: bal7.toString() });
  } else if (state.steps.fundBurn) {
    // Resume after a recorded funding burn: never re-burn, just attest + mint.
    const need6 = BigInt(state.steps.fundBurn.amount6);
    const { message, attestation } = await irisAttestation(6, state.steps.fundBurn.burnTx);
    const before7: bigint = await stellar.usdcBalance7(horizon, relayer);
    const mint = await stellar.invoke(soroban, relayerKp, cctpStellar.FORWARDER_TESTNET, "mint_and_forward", [
      stellar.nativeToScVal(Buffer.from(message.slice(2), "hex"), { type: "bytes" }),
      stellar.nativeToScVal(Buffer.from(attestation.slice(2), "hex"), { type: "bytes" }),
    ], "CctpForwarder mint_and_forward -> relayer (funding, resumed)");
    const after7: bigint = await stellar.usdcBalance7(horizon, relayer);
    if (after7 - before7 !== need6 * 10n)
      throw new Error(`funding mint delta ${after7 - before7} != ${need6 * 10n} (fee taken?)`);
    log("fundStellar", { mintTx: mint.hash, ledger: mint.ledger ?? null, relayerUsdc7: after7.toString(), resumed: true });
  } else {
    const need6 = AMOUNT6 - bal7 / 10n;
    if ((await baseUsdc(solver.address)) < need6) throw new Error("solver Base USDC too low to fund relayer");
    // Same safeguards as the Sei->Stellar builder: mintRecipient = destinationCaller =
    // CctpForwarder bytes32, real recipient only in the hook. Burn token is Base USDC.
    const fwd32 = cctpStellar.contractStrkeyToBytes32(cctpStellar.FORWARDER_TESTNET) as Hex;
    const hookData = cctpStellar.buildHookData({ forwardRecipient: relayer }) as Hex;
    const allowance = await base.readContract({
      address: BASE_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "allowance",
      args: [solver.address, TOKEN_MESSENGER_V2],
    }) as bigint;
    let approveTx: Hex | null = null;
    if (allowance < need6) {
      approveTx = await baseWallet.writeContract({
        address: BASE_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "approve",
        args: [TOKEN_MESSENGER_V2, need6],
      });
      const rc = await base.waitForTransactionReceipt({ hash: approveTx });
      if (rc.status !== "success") throw new Error(`Base USDC approve reverted: ${approveTx}`);
    }
    const sim = await base.simulateContract({
      account: solver, address: TOKEN_MESSENGER_V2, abi: MESSENGER,
      functionName: "depositForBurnWithHook",
      args: [need6, 27, fwd32, BASE_SEPOLIA_DEPLOYMENT.usdc, fwd32, 0n, 2000, hookData],
    });
    const burnTx = await baseWallet.writeContract(sim.request);
    const rc = await base.waitForTransactionReceipt({ hash: burnTx });
    if (rc.status !== "success") throw new Error(`funding burn reverted: ${burnTx}`);
    log("fundBurn", { approveTx, burnTx, block: rc.blockNumber.toString(), gasUsed: rc.gasUsed.toString(), amount6: need6.toString() });
    const { message, attestation } = await irisAttestation(6, burnTx);
    const before7: bigint = await stellar.usdcBalance7(horizon, relayer);
    const mint = await stellar.invoke(soroban, relayerKp, cctpStellar.FORWARDER_TESTNET, "mint_and_forward", [
      stellar.nativeToScVal(Buffer.from(message.slice(2), "hex"), { type: "bytes" }),
      stellar.nativeToScVal(Buffer.from(attestation.slice(2), "hex"), { type: "bytes" }),
    ], "CctpForwarder mint_and_forward -> relayer (funding)");
    const after7: bigint = await stellar.usdcBalance7(horizon, relayer);
    if (after7 - before7 !== need6 * 10n)
      throw new Error(`funding mint delta ${after7 - before7} != ${need6 * 10n} (fee taken?)`);
    log("fundStellar", { mintTx: mint.hash, ledger: mint.ledger ?? null, relayerUsdc7: after7.toString() });
  }
}

// ---- 2. shield proof + hook (persisted before the burn; resume reuses it verbatim)
if (!state.steps.shieldHook) {
  const wallet = mkBaseWallet(proverKeys);
  await wallet.sync();
  const tx = await wallet.shieldTo(ASSET_USDC, AMOUNT6, decodeAddress(receiverBatin));
  const hookData = buildHookData(shieldPayloadFromProvedTx(tx));
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  log("shieldHook", {
    hookData, hookBytes: (hookData.length - 2) / 2,
    commitments: tx.commitments.map(h32), proveMs: tx.proveMs,
  });
}
const { hookData, commitments } = state.steps.shieldHook;

// ---- 3. Stellar burn: mintRecipient = destinationCaller = wrapper, hook = shield frames
if (!state.steps.stellarBurn) {
  const bal7: bigint = await stellar.usdcBalance7(horizon, relayer);
  if (bal7 < AMOUNT7) throw new Error(`relayer Stellar USDC ${stellar.fmtUsdc(bal7)} < ${formatUnits(AMOUNT6, 6)}`);
  const args = outbound.buildStellarBurnArgs({
    caller: relayer, amount7: AMOUNT7, destinationDomain: 6,
    mintRecipientEvm: WRAPPER, destinationCallerEvm: WRAPPER,
    maxFee7: 0n, minFinalityThreshold: 2000, hookData,
  });
  const allowance: bigint = await stellar.sacAllowance(soroban, relayerKp, outbound.USDC_SAC_TESTNET, relayer, outbound.TMM_TESTNET);
  let approveTx: string | null = null;
  if (allowance < AMOUNT7) {
    const r = await stellar.sacApprove(soroban, relayerKp, outbound.USDC_SAC_TESTNET, outbound.TMM_TESTNET, AMOUNT7);
    approveTx = r.hash;
  }
  const wrapperBefore = await baseUsdc(WRAPPER);
  const poolBefore = await baseUsdc(BASE_SEPOLIA_DEPLOYMENT.pool);
  const r = await stellar.invoke(soroban, relayerKp, outbound.TMM_TESTNET, "deposit_for_burn_with_hook", [
    stellar.scAddress(args.caller), stellar.scI128(args.amount), stellar.scU32(args.destinationDomain),
    stellar.scBytes32(Buffer.from(args.mintRecipient.slice(2), "hex")), stellar.scAddress(args.burnToken),
    stellar.scBytes32(Buffer.from(args.destinationCaller.slice(2), "hex")), stellar.scI128(args.maxFee),
    stellar.scU32(args.minFinalityThreshold), stellar.scBytes(Buffer.from(args.hookData.slice(2), "hex")),
  ], "TMM deposit_for_burn_with_hook stellar->base wrapper");
  log("stellarBurn", {
    approveTx, burnTx: r.hash, ledger: r.ledger ?? null, amount7: AMOUNT7.toString(),
    wrapperUsdcBefore6: wrapperBefore.toString(), poolUsdcBefore6: poolBefore.toString(),
  });
}

// ---- 4. attestation + message verification (never execute an unverified message)
if (!state.steps.attestation) {
  const { message, attestation } = await irisAttestation(27, state.steps.stellarBurn.burnTx);
  const m = Buffer.from(message.slice(2), "hex");
  const u32 = (o: number) => m.readUInt32BE(o);
  const addr = (o: number) => "0x" + m.subarray(o + 12, o + 32).toString("hex");
  const amount = BigInt("0x" + m.subarray(216, 248).toString("hex"));
  const feeExecuted = BigInt("0x" + m.subarray(312, 344).toString("hex"));
  const hook = "0x" + m.subarray(376).toString("hex");
  const checks = {
    sourceDomain27: u32(4) === 27, destDomain6: u32(8) === 6,
    destinationCallerIsWrapper: addr(108) === WRAPPER.toLowerCase(),
    mintRecipientIsWrapper: addr(184) === WRAPPER.toLowerCase(),
    amountExact: amount === AMOUNT6, feeExecutedZero: feeExecuted === 0n,
    hookExact: hook.toLowerCase() === String(hookData).toLowerCase(),
  };
  if (!Object.values(checks).every(Boolean))
    throw new Error(`attested message verification failed: ${JSON.stringify(checks)}`);
  log("attestation", { message, attestation, checks });
}

// ---- 5. self-relay wrapper.execute: mint + shield atomically
if (!state.steps.execute) {
  const { message, attestation } = state.steps.attestation;
  const sim = await base.simulateContract({
    account: solver, address: WRAPPER, abi: WRAPPER_ABI, functionName: "execute",
    args: [message, attestation],
  });
  const hash = await baseWallet.writeContract(sim.request);
  const rc = await base.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`wrapper.execute reverted: ${hash}`);
  let shielded: any = null;
  const bad: string[] = [];
  for (const l of rc.logs) {
    try {
      const d: any = decodeEventLog({ abi: WRAPPER_ABI, data: l.data, topics: l.topics });
      if (d.eventName === "Shielded") shielded = d.args;
      else bad.push(d.eventName);
    } catch { /* pool/transmitter logs */ }
  }
  if (!shielded) throw new Error(`no Shielded event in execute ${hash} (saw: ${bad.join(",") || "none"}); funds may be held in wrapper for rescue`);
  if (shielded.amount !== AMOUNT6) throw new Error(`shielded amount ${shielded.amount} != ${AMOUNT6}`);
  if (shielded.commitment0.toLowerCase() !== commitments[0].toLowerCase())
    throw new Error("shielded commitment0 != hook commitment0");
  const wrapperAfter = await baseUsdc(WRAPPER);
  log("execute", {
    tx: hash, block: rc.blockNumber.toString(), gasUsed: rc.gasUsed.toString(),
    depositId: shielded.depositId.toString(), wrapperUsdcAfter6: wrapperAfter.toString(),
    selfRelayed: true,
  });
  if (wrapperAfter !== 0n) throw new Error(`wrapper residual ${wrapperAfter} != 0`);
}

// ---- 6. ASP approve (solver is ASP poster on testnet)
if (!state.steps.aspApprove) {
  const hash = await approveBaseSepoliaDeposits({
    pool: BASE_SEPOLIA_DEPLOYMENT.pool, privateKey: solverEnv.SOLVER_EVM_PRIVATE_KEY as Hex,
    items: [{ id: BigInt(state.steps.execute.depositId), c0: commitments[0], c1: commitments[1] }],
    rpcUrl: BASE_RPC,
  });
  const rc = await base.waitForTransactionReceipt({ hash });
  log("aspApprove", { tx: hash, block: rc.blockNumber.toString(), gasUsed: rc.gasUsed.toString() });
}

// ---- 7. receiver scan + spendability: unshield 0.1 to fresh public address
const receiverWallet = mkBaseWallet(receiverKeys);
await receiverWallet.sync(BigInt(state.steps.aspApprove.block));
const privateBefore = receiverWallet.balance(ASSET_USDC);
log("receiverScan", { privateUsdc6: privateBefore.toString() });
if (privateBefore !== AMOUNT6) throw new Error(`receiver private balance ${privateBefore} != ${AMOUNT6}`);
if (!state.steps.unshield) {
  const tx = await receiverWallet.unshield(ASSET_USDC, UNSHIELD6, receiverEoa.address);
  const sim = await base.simulateContract({
    account: solver, address: BASE_SEPOLIA_DEPLOYMENT.pool, abi: BATIN_POOL_ABI,
    functionName: "transact", args: callArgs(tx) as any,
  });
  const hash = await baseWallet.writeContract(sim.request);
  const rc = await base.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`receiver unshield reverted: ${hash}`);
  log("unshield", { tx: hash, block: rc.blockNumber.toString(), gasUsed: rc.gasUsed.toString(), amount6: UNSHIELD6.toString() });
}
await receiverWallet.sync(BigInt(state.steps.unshield.block));
const privateAfter = receiverWallet.balance(ASSET_USDC);
const publicAfter = await baseUsdc(receiverEoa.address);
log("final", {
  receiverPrivateUsdc6: privateAfter.toString(), receiverPublicUsdc6: publicAfter.toString(),
  relayerStellarUsdc: stellar.fmtUsdc(await stellar.usdcBalance7(horizon, relayer)),
  solverBaseUsdc: formatUnits(await baseUsdc(solver.address), 6),
});
if (privateAfter !== AMOUNT6 - UNSHIELD6) throw new Error(`private after unshield ${privateAfter} != ${AMOUNT6 - UNSHIELD6}`);
if (publicAfter !== UNSHIELD6) throw new Error(`public after unshield ${publicAfter} != ${UNSHIELD6}`);
console.log("STELLAR->BASE PRIVATE CLAIM PROOF OK");
process.exit(0); // snarkjs worker threads otherwise keep node alive
