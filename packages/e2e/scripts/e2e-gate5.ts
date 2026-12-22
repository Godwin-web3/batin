// Batin Gate 5 on-chain end-to-end test with the REAL SDK (note encryption, keys, links, scanning)
// against the Gate 4 BatinPool on Sei Atlantic-2 TESTNET (chain 1328). NOT FOR PRODUCTION.
//
//   Alice shields 1.5 USDC -> ASP approves -> Alice pays 1 USDC via a claim link (sponsored by the
//   relayer) -> Bob (fresh key, no gas) claims through the relayer -> double claim / reclaim are
//   refused (R1/R2) -> Bob and Alice lose their phones and restore from backup files + view-key
//   scan -> Bob unshields (relayer fee) -> Alice unshields her change (self-submitted).
//
// Seeds, passphrases and the deployer key stay in memory; nothing secret is printed or written.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import * as snarkjs from "snarkjs";
import { createWalletClient, http, parseAbi, type Hex } from "viem";
import {
  BatinWallet, publicClient, relayerSubmitter, DEPLOYMENT, ATLANTIC_2, BATIN_POOL_ABI, callArgs,
  generateSeed, deriveKeys, makeBackup, restoreBackup, encodeAddress, parseLink, buildTx, proveTx, planClaim,
  linkCommitment, ASSET_USDC, b64url, randomBytes, provedTxToJSON, type Prover, type ProvedTx,
} from "../../sdk/src/index.ts";
import { createRelayer } from "../../relayer/src/server.ts";
import { viemChain, loadAccount } from "../../relayer/src/viem-chain.ts";
import { DEFAULT_LIMITS } from "../../relayer/src/policy.ts";
import { LEGACY_WASM, LEGACY_ZKEY } from "../src/prove.ts"; // deployed pool: depth 20

const KEY_FILE = process.env.DEPLOYER_KEY_FILE ?? "/workspace/sei-private-pay-keys/deployer-testnet.key";
const POOL = DEPLOYMENT.pool;
const USDC = DEPLOYMENT.usdc;
const prover: Prover = (input) => snarkjs.groth16.fullProve(input, LEGACY_WASM, LEGACY_ZKEY);

const client = publicClient();
if ((await client.getChainId()) !== 1328) throw new Error("testnet only");
const deployer = loadAccount(KEY_FILE);
const eoa = createWalletClient({ chain: ATLANTIC_2, transport: http(ATLANTIC_2.rpcUrls.default.http[0]), account: deployer });
const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const usdcBal = (a: Hex) => client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] });

const log: any[] = [];
// Backup files + passphrases go to the keys directory (outside the repo, 0600) so a crash mid-run
// doesn't strand testnet funds. Never printed, never committed.
const SECRETS_DIR = "/workspace/sei-private-pay-keys/e2e";
mkdirSync(SECRETS_DIR, { recursive: true, mode: 0o700 });
const RUN = new Date().toISOString().replace(/[:.]/g, "-");
const keep = (name: string, data: unknown) => writeFileSync(`${SECRETS_DIR}/${RUN}-${name}.json`, JSON.stringify(data), { mode: 0o600 });
async function receipt(step: string, hash: Hex, extra: Record<string, unknown> = {}) {
  const r = await client.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${step} reverted ${hash}`);
  const row = { step, tx: hash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), from: r.from, ...extra };
  log.push(row);
  console.log(JSON.stringify(row));
  return r;
}
const note = (step: string, data: Record<string, unknown>) => (log.push({ step, ...data }), console.log(JSON.stringify({ step, ...data })));

// ---------------------------------------------------------------- relayer (in-process, 127.0.0.1)
const rc = viemChain(client, KEY_FILE, POOL);
const { server, stats } = createRelayer({
  cfg: { relayer: rc.address, chainId: 1328n, pool: POOL, minUnshieldFee: { "1": 10n ** 16n, "2": 50_000n }, ...DEFAULT_LIMITS },
  chain: rc.chain,
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
// LIVE_RELAYER=https://batin.vercel.app/api/relay runs the same flow through the deployed relayer.
const LIVE = process.env.LIVE_RELAYER;
const RELAYER_URL = LIVE ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const viaRelayer = relayerSubmitter(RELAYER_URL);
const RELAYER = LIVE ? ((await (await fetch(`${LIVE}/v1/info`)).json()) as { relayer: Hex }).relayer : rc.address;

try {
  // ---------------------------------------------------------------- 1. Alice: new account + backup, shield
  const seedA = generateSeed();
  const passA = b64url(randomBytes(18));
  const backupA = JSON.stringify(await makeBackup(seedA, passA));
  keep("alice", { backup: JSON.parse(backupA), passphrase: passA });
  let alice = new BatinWallet(deriveKeys(seedA), { client, prover });
  note("alice-account", { address: encodeAddress(alice.address), backupBytes: backupA.length });
  await alice.sync();
  const shield = await alice.shield(ASSET_USDC, 1_500_000n);
  await receipt("usdc-approve", await eoa.writeContract({ address: USDC, abi: ERC20, functionName: "approve", args: [POOL, 1_500_000n] }));
  const sim = await client.simulateContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(shield) as any, account: deployer });
  const rShield = await receipt("shield 1.5 USDC (pending)", await eoa.writeContract(sim.request as any), { proveMs: shield.proveMs });
  const s0 = await alice.sync(rShield.blockNumber);
  if (!s0.deposits.some((d) => d.mine && d.state === "pending" && d.amount === 1_500_000n)) throw new Error("scanner does not see Alice's pending deposit");
  note("alice-scan: own pending deposit found", { pending: true });

  // ---------------------------------------------------------------- 2. ASP approval
  const ap = await rc.approvePending(10, rShield.blockNumber);
  if (!ap.hash) throw new Error("nothing to approve");
  const rAp = await receipt("asp-approve", ap.hash, { ids: ap.ids.map(String) });
  await alice.sync(rAp.blockNumber);
  if (alice.balance(ASSET_USDC) !== 1_500_000n) throw new Error(`alice balance ${alice.balance(ASSET_USDC)}`);
  note("alice-scan-after-approval", { usdc: "1.5" });

  // ---------------------------------------------------------------- 3. pay via link (sponsored)
  const { url, tx: payTx } = await alice.createPaymentLink(ASSET_USDC, 1_000_000n, RELAYER);
  const payHash = (await viaRelayer(payTx)).hash;
  const rPay = await receipt("pay-via-link 1 USDC (sponsored)", payHash, { proveMs: payTx.proveMs });
  await alice.sync(rPay.blockNumber);
  note("link-created", { linkLength: url.length, fragmentOnly: url.includes("#v1.") });

  // ---------------------------------------------------------------- 4. Bob claims from a fresh key
  const seedB = generateSeed();
  const passB = b64url(randomBytes(18));
  const backupB = JSON.stringify(await makeBackup(seedB, passB));
  keep("bob", { backup: JSON.parse(backupB), passphrase: passB });
  let bob = new BatinWallet(deriveKeys(seedB), { client, prover });
  const claim = await bob.claim(url, viaRelayer, RELAYER);
  if (claim.status !== "claimed") throw new Error(`claim: ${claim.status}`);
  const rcClaim = await client.getTransactionReceipt({ hash: claim.hash });
  log.push({ step: "claim (fresh key, sponsored)", tx: claim.hash, block: Number(rcClaim.blockNumber), gasUsed: Number(rcClaim.gasUsed), from: rcClaim.from, leafIndex: claim.note.leafIndex });
  console.log(JSON.stringify(log.at(-1)));

  // R2: a second device / second holder of the link
  const carol = new BatinWallet(deriveKeys(generateSeed()), { client, prover });
  note("R2 double claim (client pre-check)", { result: (await carol.claim(url, viaRelayer, RELAYER)).status });
  // R1: the sender tries to reclaim after the claim landed
  note("R1 reclaim after claim (client pre-check)", { result: (await alice.claim(url, viaRelayer, RELAYER)).status });
  // R2 at the relayer: a claim proof built anyway is refused before any gas is spent
  const link = parseLink(url);
  await carol.sync();
  const leaf = carol.state!.leaves.indexOf(linkCommitment(link));
  const forced: ProvedTx = await proveTx(buildTx(planClaim(carol.keys, link, leaf, RELAYER), carol.keys, carol.state!.leaves, 1328n, POOL), prover);
  const resp = await fetch(RELAYER_URL + "/v1/transact", { method: "POST", body: JSON.stringify(provedTxToJSON(forced)) });
  note("R2 forced double claim at relayer", { http: resp.status, code: (await resp.json()).code });

  // ---------------------------------------------------------------- 5. lost phones: restore + scan
  bob = undefined as any;
  const seedB2 = await restoreBackup(JSON.parse(backupB), { passphrase: passB });
  const bob2 = new BatinWallet(deriveKeys(seedB2), { client, prover });
  const t0 = performance.now();
  const sb = await bob2.sync();
  note("bob restore + scan", { usdc: Number(bob2.balance(ASSET_USDC)) / 1e6, notesFound: sb.notes.length, ciphertextsTried: sb.scanned, leaves: sb.leaves.length, ms: Math.round(performance.now() - t0) });
  if (bob2.balance(ASSET_USDC) !== 1_000_000n) throw new Error("bob recovery failed");
  alice = undefined as any;
  const alice2 = new BatinWallet(deriveKeys(await restoreBackup(JSON.parse(backupA), { passphrase: passA })), { client, prover });
  const sa = await alice2.sync();
  const linkNote = sa.notes.find((n) => n.kind === "link");
  note("alice restore + scan", { usdc: Number(alice2.balance(ASSET_USDC)) / 1e6, outgoingLinkFound: !!linkNote, linkClaimed: linkNote?.spent });
  if (alice2.balance(ASSET_USDC) !== 500_000n || !linkNote?.spent) throw new Error("alice recovery failed");

  // ---------------------------------------------------------------- 6. unshield
  const before = await usdcBal(deployer.address);
  const un = await bob2.unshield(ASSET_USDC, 900_000n, deployer.address, 100_000n, RELAYER);
  const rUn = await receipt("bob unshield 0.9 USDC + 0.1 fee (relayer)", (await viaRelayer(un)).hash, { proveMs: un.proveMs });
  await alice2.sync(rUn.blockNumber);
  const unA = await alice2.unshield(ASSET_USDC, 500_000n, deployer.address);
  const simA = await client.simulateContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "transact", args: callArgs(unA) as any, account: deployer });
  const rUnA = await receipt("alice unshield 0.5 USDC (self-submitted)", await eoa.writeContract(simA.request as any), { proveMs: unA.proveMs });
  const after = await usdcBal(deployer.address);
  note("usdc returned to deployer", { delta: Number(after - before) / 1e6, expected: 1.5 });
  await bob2.sync(rUnA.blockNumber);
  await alice2.sync(rUnA.blockNumber);
  note("final shielded balances", { bob: Number(bob2.balance(ASSET_USDC)), alice: Number(alice2.balance(ASSET_USDC)) });
  note("relayer stats", stats());

  mkdirSync(new URL("../e2e-results/", import.meta.url), { recursive: true });
  writeFileSync(new URL("../e2e-results/gate5-atlantic-2.json", import.meta.url), JSON.stringify({
    note: "Gate 5 on-chain e2e with real SDK note encryption on Sei Atlantic-2 testnet. NOT FOR PRODUCTION. No secrets recorded.",
    chainId: 1328, pool: POOL, relayer: RELAYER, ranAt: new Date().toISOString(), steps: log,
  }, null, 2) + "\n");
} finally {
  server.close();
  await (globalThis as any).curve_bn128?.terminate();
}
