// Broadcasts a name claim. The record is stored by BatinNames on Sei, not here.
// The sponsor pays the gas and is the sender. The contract does not record the sender.
import { NextResponse } from "next/server";
import { createWalletClient, http } from "viem";
import { verifyNameSig, addressFromName, NAME_CLAIM_LABEL, type NameProof } from "@batin/sdk";
import { ATLANTIC_2 } from "@batin/sdk";
import { CONTRACTS, NETWORK } from "@/lib/config";
import { NAMES_ABI, ownName } from "@/lib/names";
import { client, relayerAccount } from "@/lib/server/chain";
import { clientKey, limits } from "@/lib/server/limits";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const j = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

function big(v: unknown): bigint {
  if (typeof v !== "string" && typeof v !== "number" && typeof v !== "bigint") throw new Error("bad field");
  return BigInt(v);
}

export async function POST(req: Request) {
  const acct = relayerAccount();
  if (!acct) return j(503, { code: "NotConfigured", error: "The testnet sponsor is not configured." });
  const who = clientKey(req);
  if (!limits.names.take(who)) return j(429, { code: "RateLimited", error: "Too many name claims from here. Try again later." });
  let proof: NameProof;
  try {
    const b = await req.json();
    proof = {
      name: String(b.name), ownerPub: big(b.ownerPub), viewX: big(b.viewX), viewY: big(b.viewY),
      authX: big(b.authX), authY: big(b.authY),
      sigRx: big(b.sigRx), sigRy: big(b.sigRy), sigS: big(b.sigS), signerX: big(b.signerX), signerY: big(b.signerY),
    };
  } catch {
    limits.names.putBack(who);
    return j(400, { code: "BadRequest", error: "That claim is not readable." });
  }
  if (!verifyNameSig(NAME_CLAIM_LABEL, proof, { chainId: BigInt(NETWORK.chainId), contract: CONTRACTS.names, nonce: 0n }) || proof.signerX !== proof.authX || proof.signerY !== proof.authY) {
    limits.names.putBack(who);
    return j(400, { code: "BadSignature", error: "This name is not signed by that Batin address." });
  }
  let mine: string | null;
  try {
    mine = await ownName(client(), addressFromName(proof.ownerPub, proof.viewX, proof.viewY));
  } catch {
    limits.names.putBack(who);
    return j(502, { code: "LookupFailed", error: "Couldn't check whether this address already has a name." });
  }
  if (mine) {
    limits.names.putBack(who);
    return j(409, { code: "Already", name: mine, error: `This address already has @${mine}.` });
  }
  try {
    const id = await client().getChainId();
    if (id !== 1328) throw new Error("not testnet");
    const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: acct });
    const args = [proof.name, proof.ownerPub, proof.viewX, proof.viewY, proof.authX, proof.authY, proof.sigRx, proof.sigRy, proof.sigS] as const;
    const { request } = await client().simulateContract({
      address: CONTRACTS.names, abi: NAMES_ABI, functionName: "claim", args, account: acct,
    });
    const hash = await wallet.writeContract(request);
    const rc = await client().waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (rc.status !== "success") throw new Error("reverted");
    return j(200, { hash, name: proof.name });
  } catch (e) {
    limits.names.putBack(who);
    const m = String((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? e);
    if (/Taken/.test(m)) return j(409, { code: "Taken", error: "That name is already on Sei." });
    if (/Reserved/.test(m)) return j(409, { code: "Reserved", error: "That name is reserved." });
    if (/BadSignature|BadKey|BadName/.test(m)) return j(400, { code: "BadSignature", error: "Sei refused the signature." });
    return j(502, { code: "SendFailed", error: "The name did not land on Sei. Nothing was saved." });
  }
}
