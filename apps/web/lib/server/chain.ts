// Server-side chain access for the testnet relayer and the testnet ASP poster.
// Keys come ONLY from environment variables (Vercel encrypted env), never from code or the repo.
import "server-only";
import { createPublicClient, createWalletClient, http, keccak256, encodeAbiParameters, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { ATLANTIC_2, BATIN_POOL_ABI, BATIN_POOL_ABI_V2, callArgs, isKnownRoot, isSpent, poolAbiFor, poolFunctionName, type ProvedTx } from "@batin/sdk";
import { CONTRACTS, LEGACY_POOLS, NETWORK } from "@/lib/config";
import { readLeafFeeWei, transactValue } from "@/lib/wallet/leaf-fee";
import { isProductionEnv, keyRolesHealth, resolveRoleKey, seedSeparationHealth, WEB_ROLE_ENV } from "./key-separation-core";

export const POOL = CONTRACTS.pool as Hex;
/** Legacy depth-20 Sei pool: ASP approval exists only for pending deposits there. */
export const LEGACY_POOL = LEGACY_POOLS.sei.pool as Hex;
let _client: PublicClient | null = null;
export function client(): PublicClient {
  return (_client ??= createPublicClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc, { retryCount: 2, timeout: 15_000 }) }) as PublicClient);
}

function account(envName: string): PrivateKeyAccount | null {
  const raw = process.env[envName]?.trim();
  if (!raw) return null;
  const k = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) return null;
  return privateKeyToAccount(k);
}
let _relayer: PrivateKeyAccount | null | undefined;
let _asp: PrivateKeyAccount | null | undefined;
function rawRelayer() { return _relayer === undefined ? (_relayer = account("BATIN_RELAYER_KEY")) : _relayer; }
function rawAsp() { return _asp === undefined ? (_asp = account("BATIN_ASP_KEY")) : _asp; }
/** Production fail-closed (audit H2): Sei relayer == ASP account disables
 *  both roles rather than running one key as sponsor + ASP poster.
 *  Outside production both keep working with a loud warning. */
function seiKeysSeparated(): boolean {
  const r = rawRelayer(), a = rawAsp();
  return !r || !a || r.address.toLowerCase() !== a.address.toLowerCase();
}
export const relayerAccount = (): PrivateKeyAccount | null =>
  isProductionEnv(process.env) && !seiKeysSeparated() ? null : rawRelayer();
export const aspAccount = (): PrivateKeyAccount | null =>
  isProductionEnv(process.env) && !seiKeysSeparated() ? null : rawAsp();

/** Names-desk key: submits BatinNames claims on Base only. Dedicated
 *  role (BATIN_NAMES_DESK_KEY); fail closed if it duplicates any other
 *  configured role address, in every environment. Small gas float only:
 *  the claim signature binds name/owner keys, so this key cannot
 *  redirect a name, spend notes, or move registry records. */
let _namesDesk: PrivateKeyAccount | null | undefined;
export function namesDeskAccount(): PrivateKeyAccount | null {
  if (_namesDesk !== undefined) return _namesDesk;
  const acct = account("BATIN_NAMES_DESK_KEY");
  if (!acct) return (_namesDesk = null);
  for (const [role, names] of Object.entries(WEB_ROLE_ENV)) {
    if (role === "namesDesk") continue;
    const other = resolveRoleKey(process.env, names.role, []);
    if (other.address && other.address.toLowerCase() === acct.address.toLowerCase()) {
      console.warn(`WARNING key-separation: BATIN_NAMES_DESK_KEY duplicates role ${role}; names desk disabled.`);
      return (_namesDesk = null);
    }
  }
  return (_namesDesk = acct);
}

/** Key separation (web roles): Sei relay/sponsor and ASP poster must be
 *  different keys, and every serverless role address is published here
 *  for health. Addresses and env names only; no key material. */
export function webKeySeparation() {
  const r = rawRelayer(), a = rawAsp();
  const separated = Boolean(r && a && r.address.toLowerCase() !== a.address.toLowerCase());
  if (r && a && !separated) {
    console.warn("WARNING key-separation: BATIN_RELAYER_KEY and BATIN_ASP_KEY are the same account. Split them (docs/solver-key-separation.md).");
  }
  const health = keyRolesHealth(process.env);
  return {
    relayer: r?.address ?? null,
    asp: a?.address ?? null,
    separated: separated && health.separated,
    production: health.production,
    roles: health.roles,
    problems: health.problems,
    seedSeparation: seedSeparationHealth(process.env),
  };
}

async function assertTestnet() {
  const id = await client().getChainId();
  if (id !== 1328) throw new Error("refusing to run: not Sei Atlantic-2 testnet");
}

export const relayChain = {
  isSpent: (nf: bigint) => isSpent(client(), nf, POOL),
  isKnownRoot: (r: bigint) => isKnownRoot(client(), r, POOL),
  async simulate(tx: ProvedTx) {
    const acct = relayerAccount();
    if (!acct) throw new Error("relayer not configured");
    // transact charges the pool leaf fee as msg.value (emergencyExit: 0);
    // the relayer fronts it, so simulate with the exact value.
    const value = transactValue(poolFunctionName(tx), await readLeafFeeWei(client(), POOL));
    await client().simulateContract({ address: POOL, abi: poolAbiFor(tx), functionName: poolFunctionName(tx), args: callArgs(tx) as any, account: acct, value });
  },
  async send(tx: ProvedTx): Promise<{ hash: Hex; costWei: bigint }> {
    const acct = relayerAccount();
    if (!acct) throw new Error("relayer not configured");
    await assertTestnet();
    const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: acct });
    const value = transactValue(poolFunctionName(tx), await readLeafFeeWei(client(), POOL));
    const { request } = await client().simulateContract({ address: POOL, abi: poolAbiFor(tx), functionName: poolFunctionName(tx), args: callArgs(tx) as any, account: acct, value });
    const hash = await wallet.writeContract(request as any);
    const rc = await client().waitForTransactionReceipt({ hash, timeout: 45_000 });
    if (rc.status !== "success") throw new Error(`reverted ${hash}`);
    // Sponsor cost includes the leaf fee it fronted, not just gas.
    return { hash, costWei: rc.gasUsed * rc.effectiveGasPrice + value };
  },
};

export type DepositState = 0 | 1 | 2 | 3;
export async function readDeposit(id: bigint) {
  const d = (await client().readContract({ address: LEGACY_POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
  const arr = Array.isArray(d) ? d : [d.commitmentsHash, d.depositor, d.assetId, d.state, d.amount];
  return { commitmentsHash: arr[0] as Hex, depositor: arr[1] as Hex, assetId: Number(arr[2]), state: Number(arr[3]) as DepositState, amount: BigInt(arr[4]) };
}
export const commitmentsHash = (c0: Hex, c1: Hex, outputCount?: bigint) =>
  outputCount === undefined
    ? keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [c0, c1]))
    : keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [c0, c1, outputCount]));

/** Testnet ASP poster: approves the given pending deposits (Spec 7.2: on testnet, approve everything). */
const ASP_MIN_SEI = 15n * 10n ** 16n; // 0.15 SEI: ~3 approvals at current gas
const ASP_TARGET_SEI = 3n * 10n ** 17n; // top up to 0.3 SEI
const RELAYER_RESERVE_SEI = 25n * 10n ** 16n;

/** The ASP poster pays ~0.04 SEI per approval and silently runs dry (deposit
 *  #12, 2026-12-15: poster at 0.032 SEI, approve needs ~0.046 upfront, error
 *  surfaced as a generic revert). Keep its float topped up from the relayer,
 *  which the sponsor already refills, before every approval. */
async function topUpAspPoster(): Promise<void> {
  const asp = aspAccount(), rel = relayerAccount();
  if (!asp || !rel || asp.address === rel.address) return;
  const [aspBal, relBal] = await Promise.all([
    client().getBalance({ address: asp.address }),
    client().getBalance({ address: rel.address }),
  ]);
  if (aspBal >= ASP_MIN_SEI) return;
  const drip = ASP_TARGET_SEI - aspBal;
  if (relBal < drip + RELAYER_RESERVE_SEI) return; // approve attempt will surface the plain error
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: rel });
  const hash = await wallet.sendTransaction({ to: asp.address, value: drip, chain: ATLANTIC_2 });
  await client().waitForTransactionReceipt({ hash, timeout: 45_000 });
}

export async function approveDeposits(items: { id: bigint; c0: Hex; c1: Hex; outputCount?: bigint }[]): Promise<Hex> {
  const acct = aspAccount();
  if (!acct) throw new Error("ASP poster not configured");
  await assertTestnet();
  await topUpAspPoster().catch(() => {});
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: acct });
  const variable = items.some((i) => i.outputCount !== undefined);
  const { request } = await client().simulateContract({
    address: LEGACY_POOL, abi: variable ? BATIN_POOL_ABI_V2 : BATIN_POOL_ABI, functionName: "approve", account: acct,
    args: (variable
      ? [items.map((i) => i.id), items.map((i) => [i.c0, i.c1]), items.map((i) => i.outputCount ?? 2n)]
      : [items.map((i) => i.id), items.map((i) => [i.c0, i.c1])]) as any,
  });
  const hash = await wallet.writeContract(request as any);
  const rc = await client().waitForTransactionReceipt({ hash, timeout: 45_000 });
  if (rc.status !== "success") throw new Error(`approve reverted ${hash}`);
  return hash;
}
