"use client";
import { useState } from "react";
import { evmAddressProblem } from "@/lib/wallet/address";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { short } from "../ui";
import { withdraw, claimLink, withdrawBase, claimBaseLink, withdrawElysium, claimElysiumLink, withdrawBnb, claimBnbLink, withdrawCelo, claimCeloLink, withdrawRobinhood, claimRobinhoodLink } from "@/lib/wallet/engine";
import { type AssetId } from "@/lib/config";
import { parseLink, linkCommitment } from "@batin/sdk";
import { Add } from "./Add";

// ------------------------------------------------------------------ claim (used by /c)
export function useClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string } | null>(null);
  const start = async () => {
    if (!link || !w.wallet) return;
    setRes(null);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { setRes({ status: "error" }); return; }
    const r = await op.run([{ id: "find", label: "Find the payment in the pool" }, { id: "prove", label: "Prove the claim on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Add it to your balance" }], (rep) => claimLink(w.wallet!, relayer, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") { await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash }); w.refresh(); }
    }
  };
  return { op, res, start };
}


/**
 * Claiming a Base link (used by /c). Never auto-started: the claim screen
 * calls one of these only on an explicit tap. Private lands in the private
 * Base balance in one sponsored proof. Public is two sponsored proofs —
 * claim into the private Base balance (free, exact), then withdraw to the
 * public Base address — so if the withdrawal step fails, the money is safe
 * in the private Base balance and can be withdrawn from the home screen.
 */
export function useBaseClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);

  const claimDefs = [
    { id: "find", label: "Find the payment in the Base pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Base gas, testnet)" },
    { id: "final", label: "Add it to your private Base balance" },
  ];

  const startPrivate = async () => {
    if (!link || !w.baseWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimBaseLink(w.baseWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash, note: "private Base balance", chain: "base" });
        w.refreshBase();
      }
    }
  };

  const startPublic = async (recipient: string) => {
    if (!link || !w.baseWallet) return;
    const to = recipient.trim() as Hex;
    // Validate before claiming: a bad address must not strand the claim
    // half-done (the money would still be safe privately, but why).
    const problem = evmAddressProblem(to, "base");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Base pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (network fee covers the gas)" },
        { id: "wfinal", label: "Update your Base balance" }],
      async (rep) => {
        const c = await claimBaseLink(w.baseWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: c.hash, note: "private Base balance", chain: "base" });
        w.refreshBase();
        // withdrawBase reports sync/prove/submit/final; map onto the second half.
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawBase(w.baseWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail), Number(link.tokenId) as AssetId, "deducted");
        await w.log({ kind: "withdraw", asset: Number(link.tokenId) as AssetId, amount: (link.amount - out.fee).toString(), hash: out.hash, to: short(to, 4), note: "private Base balance", chain: "base" });
        w.refreshBase();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };

  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}

export { linkCommitment };


/**
 * Claiming an Elysium link (used by /c). Never auto-started. Private lands
 * in the private Elysium balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDC has no value.
 */
export function useElysiumClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the Elysium pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Elysium gas, testnet)" },
    { id: "final", label: "Add it to your private Elysium balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.elysiumWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimElysiumLink(w.elysiumWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash, note: "private Elysium balance", chain: "elysium" });
        w.refreshElysium();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.elysiumWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "elysium");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Elysium pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (network fee covers the gas)" },
        { id: "wfinal", label: "Update your Elysium balance" }],
      async (rep) => {
        const c = await claimElysiumLink(w.elysiumWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: c.hash, note: "private Elysium balance", chain: "elysium" });
        w.refreshElysium();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawElysium(w.elysiumWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail), Number(link.tokenId) as AssetId, "deducted");
        await w.log({ kind: "withdraw", asset: Number(link.tokenId) as AssetId, amount: (link.amount - out.fee).toString(), hash: out.hash, to: short(to, 4), note: "private Elysium balance", chain: "elysium" });
        w.refreshElysium();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}


/**
 * Claiming an Bnb link (used by /c). Never auto-started. Private lands
 * in the private BNB balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDC has no value.
 */
export function useBnbClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the BNB pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the BNB gas, testnet)" },
    { id: "final", label: "Add it to your private BNB balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.bnbWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimBnbLink(w.bnbWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash, note: "private BNB balance", chain: "bnb" });
        w.refreshBnb();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.bnbWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "bnb");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the BNB pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (network fee covers the gas)" },
        { id: "wfinal", label: "Update your BNB balance" }],
      async (rep) => {
        const c = await claimBnbLink(w.bnbWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: c.hash, note: "private BNB balance", chain: "bnb" });
        w.refreshBnb();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawBnb(w.bnbWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail), Number(link.tokenId) as AssetId, "deducted");
        await w.log({ kind: "withdraw", asset: Number(link.tokenId) as AssetId, amount: (link.amount - out.fee).toString(), hash: out.hash, to: short(to, 4), note: "private BNB balance", chain: "bnb" });
        w.refreshBnb();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}



/**
 * Claiming a Celo link (used by /c). Never auto-started. Private lands
 * in the private Celo balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDC has no value.
 */
export function useCeloClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the Celo pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Celo gas, testnet)" },
    { id: "final", label: "Add it to your private Celo balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.celoWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimCeloLink(w.celoWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash, note: "private Celo balance", chain: "celo" });
        w.refreshCelo();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.celoWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "celo");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Celo pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (network fee covers the gas)" },
        { id: "wfinal", label: "Update your Celo balance" }],
      async (rep) => {
        const c = await claimCeloLink(w.celoWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: c.hash, note: "private Celo balance", chain: "celo" });
        w.refreshCelo();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawCelo(w.celoWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail), Number(link.tokenId) as AssetId, "deducted");
        await w.log({ kind: "withdraw", asset: Number(link.tokenId) as AssetId, amount: (link.amount - out.fee).toString(), hash: out.hash, to: short(to, 4), note: "private Celo balance", chain: "celo" });
        w.refreshCelo();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}

/**
 * Claiming a Robinhood link (used by /c). Never auto-started. Private lands
 * in the private Robinhood balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDG has no value.
 */
export function useRobinhoodClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the Robinhood pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Robinhood gas, testnet)" },
    { id: "final", label: "Add it to your private Robinhood balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.robinhoodWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimRobinhoodLink(w.robinhoodWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash, note: "private Robinhood balance", chain: "robinhood" });
        w.refreshRobinhood();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.robinhoodWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "robinhood");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Robinhood pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (network fee covers the gas)" },
        { id: "wfinal", label: "Update your Robinhood balance" }],
      async (rep) => {
        const c = await claimRobinhoodLink(w.robinhoodWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: c.hash, note: "private Robinhood balance", chain: "robinhood" });
        w.refreshRobinhood();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawRobinhood(w.robinhoodWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail), Number(link.tokenId) as AssetId, "deducted");
        await w.log({ kind: "withdraw", asset: Number(link.tokenId) as AssetId, amount: (link.amount - out.fee).toString(), hash: out.hash, to: short(to, 4), note: "private Robinhood balance", chain: "robinhood" });
        w.refreshRobinhood();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}
