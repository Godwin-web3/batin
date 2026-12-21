// True auto-shield for payment requests: the payer's external USDC goes
// straight into the pool as the receiver's private note — receiver never
// needs to be online. This service only PROVES shieldTo(receiver); it never
// touches funds. The payer's own wallet approves USDC and submits shield(),
// then the ASP approval route admits the deposit. Proof binds chain, pool,
// amount, token and receiver note, so nobody can redirect it.
// Safety: amount bounds, receiver address must decode, chain allowlist.
import { createPublicClient, defineChain, encodeFunctionData, http, type Hex } from "viem";
import {
  BatinWallet, deriveKeys, decodeAddress, BATIN_POOL_ABI, callArgs,
  DEPLOYMENT, BASE_SEPOLIA_DEPLOYMENT, ELYSIUM_TESTNET_DEPLOYMENT, BNB_TESTNET_DEPLOYMENT, CELO_SEPOLIA_DEPLOYMENT,
  type Prover,
} from "../../sdk/src/index.ts";
import { SolverError } from "./errors.ts";
import { readLeafFeeWei, shieldValue } from "./leafFee.ts";

const CHAINS: Record<string, { chainId: bigint; pool: Hex; usdc: Hex; deployBlock: bigint; rpc: string }> = {
  sei: { ...DEPLOYMENT, rpc: "https://evm-rpc-testnet.sei-apis.com" },
  base: { ...BASE_SEPOLIA_DEPLOYMENT, rpc: "https://sepolia.base.org" },
  elysium: { ...ELYSIUM_TESTNET_DEPLOYMENT, rpc: "https://testnet-rpc.elysium.kinetiq.xyz" },
  bnb: { ...BNB_TESTNET_DEPLOYMENT, rpc: "https://bsc-testnet-rpc.publicnode.com" },
  // Pool deployed 2026-12-18 at block 44304227 (SDK deployBlock set).
  celo: { ...CELO_SEPOLIA_DEPLOYMENT, rpc: "https://forno.celo-sepolia.celo-testnet.org" },
};
const MIN = 500_000n; // 0.5 USDC, matches auto-shield floor
const MAX = 500_000_000n; // 500 USDC pool deposit cap

export class ShieldRequester {
  #seed: Uint8Array;
  #prover: Prover;
  #rpcs: Record<string, string>;
  constructor(opts: { seed: Uint8Array; prover: Prover; rpcs?: Record<string, string> }) {
    this.#seed = opts.seed;
    this.#prover = opts.prover;
    this.#rpcs = opts.rpcs ?? {};
  }

  async prove(body: any, blinding?: bigint) {
    const chainName = String(body?.chain ?? "");
    const cfg = CHAINS[chainName];
    if (!cfg) throw new SolverError("BAD_CHAIN", "chain must be sei, base, elysium, bnb or celo.", 400);
    let amount: bigint;
    try { amount = BigInt(String(body?.amount ?? "")); } catch { throw new SolverError("BAD_AMOUNT", "amount must be an integer of USDC base units.", 400); }
    if (amount < MIN || amount > MAX) throw new SolverError("BAD_AMOUNT", "amount must be between 0.5 and 500 USDC.", 400);
    let receiver;
    try { receiver = decodeAddress(String(body?.receiver ?? "")); }
    catch { throw new SolverError("BAD_RECEIVER", "receiver must be a batin1 address.", 400); }
    const rpc = this.#rpcs[chainName] || cfg.rpc;
    const chain = defineChain({
      id: Number(cfg.chainId), name: chainName,
      nativeCurrency: { name: "Native", symbol: "NATIVE", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } }, testnet: true,
    });
    const client = createPublicClient({ chain, transport: http(rpc) });
    const w = new BatinWallet(deriveKeys(this.#seed), {
      client: client as any, prover: this.#prover, pool: cfg.pool,
      chainId: cfg.chainId, fromBlock: cfg.deployBlock,
      // Sei RPC prunes old logs (fromBlock before earliest -> "Missing or
      // invalid parameters"); the verified events archive carries history.
      allowOtherPool: true, useArchive: chainName === "sei", logChunk: 2000n,
    });
    await w.sync();
    // The payer submits pool.shield themselves: it must carry the pool's
    // leaf fee as msg.value (USDC shield). Read it from the pool and hand
    // it back so the payer's wallet sends exactly that value.
    const leafFeeWei = await readLeafFeeWei(client as never, cfg.pool);
    const tx = await w.shieldTo(2n, amount, receiver, blinding);
    const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
    return {
      chain: chainName, chainId: Number(cfg.chainId), pool: cfg.pool, usdc: cfg.usdc,
      amount: amount.toString(),
      leafFeeWei: leafFeeWei.toString(),
      // msg.value the payer must send with the shield calldata.
      value: shieldValue(2n, amount, leafFeeWei).toString(),
      calldata: encodeFunctionData({ abi: BATIN_POOL_ABI as any, functionName: "shield", args: callArgs(tx) as any }),
      commitments: [h32(tx.commitments[0]), h32(tx.commitments[1])],
      callArgs: callArgs(tx),
    };
  }
}
