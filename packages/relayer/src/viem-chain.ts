// RelayerChain backed by viem + a local key (testnet). The key is read from a file and never logged.
import { readFileSync } from "node:fs";
import { createWalletClient, http, parseAbi, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ATLANTIC_2, isKnownRoot, isSpent, callArgs, fetchPoolEvents, poolAbiFor, poolFunctionName } from "../../sdk/src/chain.ts";
import { BATIN_POOL_ABI, BATIN_POOL_ABI_V2 } from "../../sdk/src/abi.ts";
import type { ProvedTx } from "../../sdk/src/tx.ts";
import type { RelayerChain } from "./server.ts";

export function loadAccount(keyFile: string) {
  const raw = readFileSync(keyFile, "utf8").trim();
  return privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
}

export function viemChain(client: PublicClient, keyFile: string, pool: Hex): { chain: RelayerChain; address: Hex; approvePending: (max?: number, minBlock?: bigint) => Promise<{ hash?: Hex; ids: bigint[] }> } {
  const account = loadAccount(keyFile);
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(ATLANTIC_2.rpcUrls.default.http[0]), account });
  // transact charges the pool leaf fee as msg.value (emergencyExit inserts
  // no leaves and must send 0); the relayer fronts it. leafFeeWei is
  // immutable per pool, so read once and cache.
  const LEAF_FEE_ABI = parseAbi(["function leafFeeWei() view returns (uint256)"]);
  let leafFee: Promise<bigint> | null = null;
  const readLeafFee = () => (leafFee ??= (client.readContract({
    address: pool, abi: LEAF_FEE_ABI, functionName: "leafFeeWei",
  }) as Promise<bigint>).catch((e) => { leafFee = null; throw e; }));
  // Route by circuit generation: exit txs go to emergencyExit on 12-input pools.
  const req = async (tx: ProvedTx) => ({
    address: pool, abi: poolAbiFor(tx), functionName: poolFunctionName(tx),
    args: callArgs(tx) as any, account,
    value: poolFunctionName(tx) === "emergencyExit" ? 0n : await readLeafFee(),
  });
  const chain: RelayerChain = {
    isSpent: (nf) => isSpent(client, nf, pool),
    isKnownRoot: (r) => isKnownRoot(client, r, pool),
    simulate: async (tx) => {
      await client.simulateContract(await req(tx));
    },
    send: async (tx) => {
      const r = await req(tx);
      const { request } = await client.simulateContract(r);
      const hash = await wallet.writeContract(request as any);
      const rc = await client.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error(`reverted ${hash}`);
      // Sponsor cost includes the leaf fee fronted, not just gas.
      return { hash, costWei: rc.gasUsed * rc.effectiveGasPrice + r.value };
    },
  };
  /** Testnet ASP poster: approves every PENDING deposit (Spec 7.2 "approval script approves everything"). */
  async function approvePending(max = 10, minBlock = 0n) {
    const ev = await fetchPoolEvents(client, pool, undefined, undefined, minBlock);
    const done = new Set([...ev.approved.map((a) => a.id), ...ev.refunded.map((r) => r.id)]);
    const pending = ev.deposits.filter((d) => !done.has(d.id)).slice(0, max);
    if (!pending.length) return { ids: [] };
    const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
    const variable = pending.some((p) => p.outputCount !== undefined);
    const { request } = await client.simulateContract({
      address: pool, abi: variable ? BATIN_POOL_ABI_V2 : BATIN_POOL_ABI, functionName: "approve", account,
      args: (variable
        ? [pending.map((p) => p.id), pending.map((p) => [h32(p.c0), h32(p.c1)]), pending.map((p) => p.outputCount ?? 2n)]
        : [pending.map((p) => p.id), pending.map((p) => [h32(p.c0), h32(p.c1)])]) as any,
    });
    const hash = await wallet.writeContract(request as any);
    const rc = await client.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error(`approve reverted ${hash}`);
    return { hash, ids: pending.map((p) => p.id) };
  }
  return { chain, address: account.address, approvePending };
}
