// Shield address: per-user CREATE2 vault. Plain USDC transfer in from any
// exchange/wallet; this watcher sweeps >=0.5 into the pool as the receiver's
// private note and ASP-approves. Receiver offline. Operator trust as in
// ShieldVault.sol (testnet). Registry persists receiver->vault mapping.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, defineChain, http, keccak256, parseAbi,
  toBytes, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decodeAddress } from "../../sdk/src/index.ts";
import { SolverError } from "./errors.ts";
import type { ShieldRequester } from "./shieldRequest.ts";

export const SHIELD_FACTORIES: Record<string, Hex | null> = {
  sei: null, // solver Sei gas float too low to deploy yet
  base: "0xd6fcd7ecd8b59039746d7c2c2e8168ba07577f0f",
  elysium: "0x58d8a470ba0d2265822c8e7b3208144154184f80",
  bnb: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f",
};
const CHAINS: Record<string, { id: number; rpc: string; usdc: Hex; pool: Hex }> = {
  base: { id: 84532, rpc: "https://base-sepolia-rpc.publicnode.com", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27" },
  elysium: { id: 99801, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" },
  bnb: { id: 97, rpc: "https://bsc-testnet-rpc.publicnode.com", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" },
};
const FACTORY_ABI = parseAbi([
  "function vaultAddress(bytes32) view returns (address)",
  "function deploy(bytes32) returns (address)",
]);
const VAULT_ABI = parseAbi(["function sweep(bytes,uint256)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const MIN = 500_000n;

type Entry = { receiver: string; vaults: Record<string, string> };

export class ShieldAddresses {
  #file: string;
  #entries = new Map<string, Entry>();
  #key: Hex;
  #prover: ShieldRequester;
  #approve: (chain: string, id: bigint, commitments: string[]) => Promise<void>;
  #busy = false;

  constructor(opts: {
    file: string; evmPrivateKey: Hex; prover: ShieldRequester;
    approve: (chain: string, id: bigint, commitments: string[]) => Promise<void>;
  }) {
    this.#file = opts.file;
    this.#key = opts.evmPrivateKey;
    this.#prover = opts.prover;
    this.#approve = opts.approve;
    if (existsSync(this.#file)) {
      try {
        for (const e of JSON.parse(readFileSync(this.#file, "utf8")) as Entry[]) {
          this.#entries.set(e.receiver, e);
        }
      } catch { /* start fresh */ }
    }
  }

  #save() {
    writeFileSync(this.#file, JSON.stringify([...this.#entries.values()], null, 2));
  }

  #clients(chainName: string) {
    const c = CHAINS[chainName];
    const chain = defineChain({
      id: c.id, name: chainName,
      nativeCurrency: { name: "Native", symbol: "NATIVE", decimals: 18 },
      rpcUrls: { default: { http: [c.rpc] } }, testnet: true,
    });
    return {
      cfg: c,
      pub: createPublicClient({ chain, transport: http(c.rpc) }),
      wal: createWalletClient({ account: privateKeyToAccount(this.#key), chain, transport: http(c.rpc) }),
    };
  }

  async register(body: any) {
    const receiver = String(body?.receiver ?? "");
    try { decodeAddress(receiver); } catch {
      throw new SolverError("BAD_RECEIVER", "receiver must be a batin1 address.", 400);
    }
    const hash = keccak256(toBytes(receiver));
    const vaults: Record<string, string> = {};
    for (const [name, factory] of Object.entries(SHIELD_FACTORIES)) {
      if (!factory || !CHAINS[name]) continue;
      const { pub } = this.#clients(name);
      vaults[name] = await pub.readContract({
        address: factory, abi: FACTORY_ABI, functionName: "vaultAddress", args: [hash],
      }) as string;
    }
    this.#entries.set(receiver, { receiver, vaults });
    this.#save();
    return { receiver, shieldAddresses: vaults, unavailable: ["sei", "stellar"] };
  }

  /** Poll vaults; sweep any balance >= 0.5 USDC into the receiver note. */
  async sweepAll(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      for (const entry of this.#entries.values()) {
        for (const [name, vault] of Object.entries(entry.vaults)) {
          try { await this.#sweepOne(name, entry.receiver, vault as Hex); }
          catch (e) { console.error(`shield-address sweep ${name} ${vault}:`, (e as Error).message); }
        }
      }
    } finally { this.#busy = false; }
  }

  async #sweepOne(chainName: string, receiver: string, vault: Hex) {
    const { cfg, pub, wal } = this.#clients(chainName);
    const bal = await pub.readContract({
      address: cfg.usdc, abi: ERC20, functionName: "balanceOf", args: [vault],
    }) as bigint;
    if (bal < MIN) return;
    const amount = bal > 500_000_000n ? 500_000_000n : bal;
    const proof = await this.#prover.prove({ chain: chainName, amount: amount.toString(), receiver });
    const hash = keccak256(toBytes(receiver));
    const code = await pub.getCode({ address: vault });
    if (!code || code === "0x") {
      const dh = await wal.writeContract({
        address: SHIELD_FACTORIES[chainName]!, abi: FACTORY_ABI, functionName: "deploy", args: [hash],
      });
      await pub.waitForTransactionReceipt({ hash: dh });
    }
    const sh = await wal.writeContract({
      address: vault, abi: VAULT_ABI, functionName: "sweep", args: [proof.calldata as Hex, amount],
    });
    const rc = await pub.waitForTransactionReceipt({ hash: sh });
    if (rc.status !== "success") throw new Error(`sweep reverted ${sh}`);
    let depId: bigint | null = null;
    for (const log of rc.logs) {
      if (log.address.toLowerCase() === cfg.pool.toLowerCase()
        && log.data.toLowerCase().includes(proof.commitments[0].slice(2).toLowerCase())) {
        depId = BigInt(log.topics[1] ?? "0x0");
      }
    }
    console.log(`shield-address swept ${amount} on ${chainName} vault=${vault} tx=${sh} deposit=${depId}`);
    if (depId !== null) await this.#approve(chainName, depId, proof.commitments);
  }

  start(intervalMs = 30_000) {
    const t = setInterval(() => void this.sweepAll(), intervalMs);
    t.unref?.();
    void this.sweepAll();
  }
}
