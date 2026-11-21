// One-shot deploy of BatinNames from the testnet sponsor. Removed once the address is known.
import { NextResponse } from "next/server";
import { createWalletClient, http } from "viem";
import { ATLANTIC_2 } from "@batin/sdk";
import { NETWORK } from "@/lib/config";
import { NAMES_ABI } from "@/lib/names";
import { NAMES_BYTECODE } from "@/lib/server/namesBytecode";
import { client, relayerAccount } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const acct = relayerAccount();
  if (!acct) return NextResponse.json({ error: "sponsor not configured" }, { status: 503 });
  const id = await client().getChainId();
  if (id !== 1328) return NextResponse.json({ error: "not testnet" }, { status: 400 });
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: acct });
  const hash = await wallet.deployContract({ abi: NAMES_ABI, bytecode: NAMES_BYTECODE, account: acct, chain: ATLANTIC_2 });
  const rc = await client().waitForTransactionReceipt({ hash, timeout: 60_000 });
  return NextResponse.json({ hash, address: rc.contractAddress });
}
