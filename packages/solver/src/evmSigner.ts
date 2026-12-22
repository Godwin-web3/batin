// Destination-chain payout signer, backed by viem.
//
// The private key comes from SOLVER_EVM_PRIVATE_KEY or SOLVER_EVM_KEY_FILE
// (a file containing the hex key, like the relayer's RELAYER_KEY_FILE). It
// is never logged or committed. Testnet chains only: the chain map below is
// the solver's testnet list, and EvmPayoutAdapter additionally checks the
// RPC-reported chain id and the USDC balance before this signer is called.

import { readFileSync } from "node:fs";
import { createWalletClient, erc20Abi, http, type Chain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia, baseSepolia, optimismSepolia, polygonAmoy, sepolia } from "viem/chains";
import type { EvmSigner } from "./payout.ts";

const VIEM_CHAINS: Record<number, Chain> = {
  84532: baseSepolia,
  421614: arbitrumSepolia,
  11155420: optimismSepolia,
  80002: polygonAmoy,
  11155111: sepolia,
};

/** @deprecated Legacy single-key loader. New wiring uses loadRoleKey (keys.ts). */
export function loadEvmPrivateKey(opts: {
  evmPrivateKey: string | null;
  evmKeyFile: string | null;
}): Hex {
  let raw: string | null = null;
  if (opts.evmPrivateKey) raw = opts.evmPrivateKey.trim();
  else if (opts.evmKeyFile) raw = readFileSync(opts.evmKeyFile, "utf8").trim();
  if (!raw) {
    throw new Error(
      "PAYOUT_MODE=evm needs a role key (SOLVER_PAYOUT_KEY_FILE) or legacy SOLVER_EVM_KEY_FILE (testnet key only).",
    );
  }
  const hex = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("Solver EVM private key must be 32 bytes of hex. Refusing to start.");
  }
  return hex as Hex;
}

/**
 * Builds the signer function EvmPayoutAdapter expects. Broadcasts an ERC-20
 * transfer via viem and returns the tx hash as soon as it exists; the
 * adapter then persists the hash and polls for the receipt.
 *
 * Any viem error is reported with outcomeUnknown=true: once we have asked
 * viem to send, we cannot always tell whether the tx reached the network,
 * so the solver parks the quote for reconciliation instead of retrying and
 * risking a double payout. (Pre-flight failures we can prove — wrong chain,
 * insufficient USDC — are caught by the adapter before signing.)
 */
export function createViemSigner(opts: {
  privateKey: Hex;
  rpcUrls: Record<number, string>;
}): EvmSigner {
  const account = privateKeyToAccount(opts.privateKey);
  const signer: EvmSigner = Object.assign(
    async (req: Parameters<EvmSigner>[0]): Promise<string> => {
      const chain = VIEM_CHAINS[req.chain.chainId];
      if (!chain) {
        const err = new Error(`No viem chain definition for ${req.chain.chainId}; refusing to sign.`);
        throw err;
      }
      const wallet = createWalletClient({
        account,
        chain,
        transport: http(opts.rpcUrls[req.chain.chainId] || chain.rpcUrls.default.http[0]),
      });
      try {
        return await wallet.writeContract({
          address: req.tokenAddress as Hex,
          abi: erc20Abi,
          functionName: "transfer",
          args: [req.to as Hex, BigInt(req.amount)],
        });
      } catch (err) {
        const wrapped = new Error(
          `viem transfer on ${req.chain.name} failed: ${(err as Error).message?.split("\n")[0] ?? String(err)}`,
        ) as Error & { outcomeUnknown?: boolean };
        wrapped.outcomeUnknown = true;
        throw wrapped;
      }
    },
    { address: account.address },
  );
  return signer;
}
