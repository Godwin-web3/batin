// RelayerChain backed by viem + a local key (testnet). The key is read from a file and never logged.
import { readFileSync } from "node:fs";
import { createWalletClient, http, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ATLANTIC_2, isKnownRoot, isSpent, callArgs, fetchPoolEvents } from "../../sdk/src/chain.ts";
import { BATIN_POOL_ABI } from "../../sdk/src/abi.ts";
import type { ProvedTx } from "../../sdk/src/tx.ts";
import type { RelayerChain } from "./server.ts";

export function loadAccount(keyFile: string) {
  const raw = readFileSync(keyFile, "utf8").trim();
  return privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
}

export function viemChain(client: PublicClient, keyFile: string, pool: Hex): { chain: RelayerChain; address: Hex; approvePending: (max?: number, minBlock?: bigint) => Promise<{ hash?: Hex; ids: bigint[] }> } {
  const account = loadAccount(keyFile);
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(ATLANTIC_2.rpcUrls.default.http[0]), account });
  const req = (tx: ProvedTx) => ({ address: pool, abi: BATIN_POOL_ABI, functionName: "transact" as const, args: callArgs(tx) as any, account });
  const chain: RelayerChain = {
    isSpent: (nf) => isSpent(client, nf, pool),
    isKnownRoot: (r) => isKnownRoot(client, r, pool),
    simulate: async (tx) => {
      await client.simulateContract(req(tx));
    },
    send: async (tx) => {
      const { request } = await client.simulateContract(req(tx));
      const hash = await wallet.writeContract(request as any);
      const rc = await client.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error(`reverted ${hash}`);
      return { hash, costWei: rc.gasUsed * rc.effectiveGasPrice };
    },
  };
  /** Testnet ASP poster: approves every PENDING deposit (Spec 7.2 "approval script approves everything"). */
  async function approvePending(max = 10, minBlock = 0n) {
    const ev = await fetchPoolEvents(client, pool, undefined, undefined, minBlock);
    const done = new Set([...ev.approved.map((a) => a.id), ...ev.refunded.map((r) => r.id)]);
    const pending = ev.deposits.filter((d) => !done.has(d.id)).slice(0, max);
    if (!pending.length) return { ids: [] };
    const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
    const { request } = await client.simulateContract({
      address: pool, abi: BATIN_POOL_ABI, functionName: "approve", account,
      args: [pending.map((p) => p.id), pending.map((p) => [h32(p.c0), h32(p.c1)])] as any,
    });
    const hash = await wallet.writeContract(request as any);
    const rc = await client.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error(`approve reverted ${hash}`);
    return { hash, ids: pending.map((p) => p.id) };
  }
  return { chain, address: account.address, approvePending };
}
