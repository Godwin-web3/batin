// True auto-shield for payment requests: the payer's external USDC goes
// straight into the pool as the receiver's private note — receiver never
// needs to be online. This service only PROVES shieldTo(receiver); it never
// touches funds. The payer's own wallet approves USDC and submits shield(),
// then the ASP approval route admits the deposit. Proof binds chain, pool,
// amount, token and receiver note, so nobody can redirect it.
// Safety: amount bounds, receiver address must decode, chain allowlist.
import { createPublicClient, defineChain, encodeFunctionData, http, type Hex } from "viem";
import {
  BatinWallet, deriveKeys, decodeAddress, BATIN_POOL_ABI, callArgs, poolAbiFor,
  DEPLOYMENT, BASE_SEPOLIA_DEPLOYMENT, ELYSIUM_TESTNET_DEPLOYMENT, BNB_TESTNET_DEPLOYMENT, CELO_SEPOLIA_DEPLOYMENT,
  type Prover,
} from "../../sdk/src/index.ts";
import { SolverError } from "./errors.ts";
import { readLeafFeeWei, shieldValue } from "./leafFee.ts";

type ChainCfg = {
  chainId: bigint; pool: Hex; usdc: Hex; deployBlock: bigint; rpc: string;
  depth?: number; generation?: 1 | 2 | 3;
  /** assetId -> token, for chains whose pool holds more than USDC. */
  tokens?: Record<number, Hex>;
  /** Asset assumed when the request omits assetId (default 2 USDC;
   *  Robinhood's dollar asset is MockUSDG id 3, there is no USDC). */
  defaultAssetId?: number;
};
const CHAINS: Record<string, ChainCfg> = {
  sei: { ...DEPLOYMENT, rpc: "https://evm-rpc-testnet.sei-apis.com", depth: 27, generation: 3 },
  // Depth-27 multi-asset redeploy (2026-12-21): USDC 2 + MockUSDG 3.
  base: {
    ...BASE_SEPOLIA_DEPLOYMENT, rpc: "https://base-sepolia-rpc.publicnode.com",
    depth: 27, generation: 3,
    tokens: { 2: BASE_SEPOLIA_DEPLOYMENT.usdc, 3: BASE_SEPOLIA_DEPLOYMENT.mockUsdg },
  },
  elysium: { ...ELYSIUM_TESTNET_DEPLOYMENT, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", depth: 27, generation: 3 },
  bnb: { ...BNB_TESTNET_DEPLOYMENT, rpc: "https://bsc-testnet-rpc.publicnode.com", depth: 27, generation: 3 },
  // Pool deployed 2026-12-18 at block 44304227 (SDK deployBlock set).
  celo: { ...CELO_SEPOLIA_DEPLOYMENT, rpc: "https://forno.celo-sepolia.celo-testnet.org" },
  // Gen-3 depth-27 instant-shield pool (deployments/robinhood-testnet.json,
  // deployed 2026-12-21 at block 167618583). No USDC: MockUSDG id 3 only
  // (native ETH id 1 is not shield-requested here).
  robinhood: {
    chainId: 46630n, pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
    usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", deployBlock: 167618583n,
    rpc: "https://rpc.testnet.chain.robinhood.com",
    depth: 27, generation: 3, defaultAssetId: 3,
    tokens: { 3: "0x6A57A748771f2d499E4B499B51075feB382218A2" },
  },
};
const MIN = 500_000n; // 0.5 USDC, matches auto-shield floor
const MAX = 500_000_000n; // 500 USDC pool deposit cap

export class ShieldRequester {
  #seed: Uint8Array;
  #prover: Prover;
  #baseProver: Prover;
  #rpcs: Record<string, string>;
  constructor(opts: { seed: Uint8Array; prover: Prover; baseProver?: Prover; rpcs?: Record<string, string> }) {
    this.#seed = opts.seed;
    this.#prover = opts.prover;
    this.#baseProver = opts.baseProver ?? opts.prover;
    this.#rpcs = opts.rpcs ?? {};
  }

  async prove(body: any, blinding?: bigint) {
    const chainName = String(body?.chain ?? "");
    const cfg = CHAINS[chainName];
    if (!cfg) throw new SolverError("BAD_CHAIN", "chain must be sei, base, elysium, bnb, celo or robinhood.", 400);
    let amount: bigint;
    try { amount = BigInt(String(body?.amount ?? "")); } catch { throw new SolverError("BAD_AMOUNT", "amount must be an integer of USDC base units.", 400); }
    if (amount < MIN || amount > MAX) throw new SolverError("BAD_AMOUNT", "amount must be between 0.5 and 500 USDC.", 400);
    // Asset binding: absent = USDC (2). A present assetId must be one this
    // chain's pool actually holds — never coerced to USDC.
    const assetId = body?.assetId === undefined || body?.assetId === null ? (cfg.defaultAssetId ?? 2) : Number(body.assetId);
    // A tokens map is exhaustive: Robinhood asset 2 must not fall back to
    // its MockUSDG "usdc" field and silently shield the wrong asset id.
    const token = cfg.tokens ? cfg.tokens[assetId] : (assetId === 2 ? cfg.usdc : undefined);
    if (!token) throw new SolverError("BAD_ASSET", `asset ${body?.assetId} is not held by the ${chainName} pool.`, 400);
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
    const depth = cfg.depth ?? 20;
    const w = new BatinWallet(deriveKeys(this.#seed), {
      client: client as any, prover: depth === 27 ? this.#baseProver : this.#prover, pool: cfg.pool,
      chainId: cfg.chainId, fromBlock: cfg.deployBlock, depth, variableOutputs: depth === 27,
      // Sei RPC prunes old logs (fromBlock before earliest -> "Missing or
      // invalid parameters"); the verified events archive carries history.
      allowOtherPool: true, useArchive: chainName === "sei", logChunk: 2000n,
    });
    await w.sync();
    // The payer submits pool.shield themselves: it must carry the pool's
    // leaf fee as msg.value (USDC shield). Read it from the pool and hand
    // it back so the payer's wallet sends exactly that value.
    const leafFeeWei = await readLeafFeeWei(client as never, cfg.pool);
    const tx = await w.shieldTo(BigInt(assetId), amount, receiver, blinding);
    const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
    return {
      chain: chainName, chainId: Number(cfg.chainId), pool: cfg.pool, usdc: cfg.usdc,
      assetId, token,
      amount: amount.toString(),
      leafFeeWei: leafFeeWei.toString(),
      // msg.value the payer must send with the shield calldata.
      value: shieldValue(BigInt(assetId), amount, leafFeeWei).toString(),
      calldata: encodeFunctionData({ abi: poolAbiFor(tx, cfg.generation ?? 1) as any, functionName: "shield", args: callArgs(tx) as any }),
      commitments: [h32(tx.commitments[0]), h32(tx.commitments[1])],
      callArgs: callArgs(tx),
    };
  }
}
