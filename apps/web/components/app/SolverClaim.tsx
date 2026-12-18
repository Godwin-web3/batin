"use client";
// Cross-chain claim through the Batin solver (testnet prototype).
//
// Only shown when a solver is configured (same-origin /api/solver proxy) and
// the link is USDC. If the solver cannot be reached or offers no chain, the
// claim screen stops and says so plainly — it never silently spends the link
// into the Sei balance. Claiming into Sei from there is an explicit tap.
//
// The flow: pick a chain, enter a destination address, get a quote, read the
// fee and the trust disclosure, confirm. Confirming claims the link privately
// on Sei into the solver's one-time Batin address (the link secret never
// leaves this device), then this screen watches the quote until the solver
// pays out on the destination chain.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  SolverClient, SolverError, formatUsdcAmount, isSolverQuoteExpired,
  type Link as BLink, type SolverChain, type SolverQuote,
} from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { ChainMark } from "./ui";
import { useOp } from "./op";
import { Success, short } from "./ui";
import { claimLinkForSolver, explain } from "@/lib/wallet/engine";
import { SOLVER_URL } from "@/lib/config";
import { evmAddressProblem } from "@/lib/wallet/address";
import { IconWarn } from "./icons";

const usdc = (v: bigint) => `${formatUsdcAmount(v)} USDC`;

function solverClient(): SolverClient | null {
  return SOLVER_URL ? new SolverClient(SOLVER_URL) : null;
}

export function useSolverChains(enabled: boolean): {
  chains: SolverChain[];
  settled: boolean;
  unavailable: boolean;
  checking: boolean;
  reason: string | null;
  retry: () => void;
} {
  const [chains, setChains] = useState<SolverChain[]>([]);
  const [settled, setSettled] = useState(false);
  const [checking, setChecking] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) { setChains([]); setSettled(false); setChecking(false); return; }
    const client = solverClient();
    if (!client) { setChains([]); setSettled(true); setChecking(false); return; }
    let live = true;
    // Checking is its own state, set synchronously by retry() too, so the
    // unavailable screen stays mounted with a visible "Checking again…"
    // instead of flashing back to itself when a check fails fast.
    setChecking(true);
    const ac = new AbortController();
    const sleep = (ms: number) => new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      ac.signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
    });
    (async () => {
      // Mobile data plus the same-origin proxy plus the solver can be slow,
      // and one dropped request should not declare cross-chain unavailable.
      // Try three times with backoff and a generous per-try timeout.
      let lastError: unknown = null;
      for (let i = 0; i < 3 && live; i++) {
        if (i > 0) await sleep(i === 1 ? 1_000 : 2_500);
        if (!live) return;
        // Per-try controller: a timeout must not poison the next attempt.
        const tryAc = new AbortController();
        const onOuterAbort = () => tryAc.abort();
        ac.signal.addEventListener("abort", onOuterAbort, { once: true });
        const timer = setTimeout(() => tryAc.abort(), 25_000);
        try {
          const all = await client.listChains(tryAc.signal);
          if (!live) return;
          // Public payout needs inventory; private-Base needs none (CCTP carries
          // the money), so a chain offering either is worth showing.
          setChains(all.filter((c) => (c.enabled && c.available) || c.privateBaseAvailable || c.privateElysiumAvailable || c.privateBnbAvailable || c.privateCeloAvailable));
          setReason(null);
          setSettled(true);
          setChecking(false);
          return;
        } catch (e) {
          lastError = e;
          if ((e as { name?: string })?.name === "AbortError" && !live) return;
        } finally {
          clearTimeout(timer);
          ac.signal.removeEventListener("abort", onOuterAbort);
        }
      }
      if (!live) return;
      setChains([]);
      setReason(
        lastError instanceof SolverError ? lastError.message
          : "The cross-chain service did not answer. Check your connection and try again.",
      );
      setSettled(true);
      setChecking(false);
    })();
    return () => { live = false; ac.abort(); };
  }, [enabled, attempt]);
  return {
    chains,
    settled,
    unavailable: settled && chains.length === 0,
    checking,
    reason,
    retry: () => { setChecking(true); setAttempt((n) => n + 1); },
  };
}

/**
 * Shown when a solver is configured for a USDC link but cannot be reached
 * (or offers no chain right now). Nothing has been claimed; the receiver
 * chooses to retry or to claim into Sei — the link is never spent for them.
 */
export function SolverUnavailable({ amount, checking, reason, onRetry, onSei, onPrivateStellar }: {
  amount: bigint;
  checking: boolean;
  reason?: string | null;
  onRetry: () => void;
  onSei: () => void;
  /** Offered even while the solver is unreachable, so Sei is never the only way forward. */
  onPrivateStellar?: () => void;
}) {
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="notice rubric withicon" role="alert">
        <IconWarn width={20} height={20} aria-hidden="true" />
        <p>
          Cross-chain claim couldn&apos;t be reached right now, so this {usdc(amount)} link
          has <strong>not</strong> been claimed yet. Nothing has moved. You can try the
          cross-chain check again, or claim into your private Sei balance instead.
        </p>
        {reason ? <p>{reason}</p> : null}
      </div>
      <button className="btn block" disabled={checking} onClick={onRetry} aria-live="polite">
        {checking ? "Checking again… this can take a few seconds" : "Retry cross-chain claim"}
      </button>
      {onPrivateStellar ? (
        <button className="btn ghost block" disabled={checking} onClick={onPrivateStellar}><ChainMark chain="stellar" size={20} />Claim privately on Stellar</button>
      ) : null}
      <button className="btn ghost block" disabled={checking} onClick={onSei}>Claim into my Sei balance instead</button>
    </div>
  );
}

/** The destination choice shown before any claim starts. Sei is the default. */
export function SolverDestinationChoice({ chains, amount, onSei, onChain, onPrivateBase, onPrivateStellar, stellarNotWired, onPrivateElysium, onPrivateBnb, onPrivateCelo }: {
  chains: SolverChain[];
  amount: bigint;
  onSei: () => void;
  onChain: (chain: SolverChain) => void;
  onPrivateBase: (chain: SolverChain) => void;
  /** Claim privately on Stellar (preview flag only). Absent = choice not offered. */
  onPrivateStellar?: () => void;
  /** Adapter is still a stub: the choice is shown, honestly labelled, and leads to a screen that says so — never a silent Sei claim instead. */
  stellarNotWired?: boolean;
  /** Claim privately on Elysium (preview flag only; MockUSDC, solver inventory). */
  onPrivateElysium?: (chain: SolverChain) => void;
  /** Claim privately on BNB (flag only; MockUSDC, solver inventory). */
  onPrivateBnb?: (chain: SolverChain) => void;
  /** Claim privately on Celo (flag only; real USDC, solver inventory). */
  onPrivateCelo?: (chain: SolverChain) => void;
}) {
  const privateBase = chains.find((c) => c.privateBaseAvailable);
  const privateElysium = chains.find((c) => c.privateElysiumAvailable);
  const privateBnb = chains.find((c) => c.privateBnbAvailable);
  const privateCelo = chains.find((c) => c.privateCeloAvailable);
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="field">
        <p className="label">Where should it land?</p>
        <p className="help">
          Nothing has been claimed yet. Pick where this {usdc(amount)} goes — you will see the
          exact fee before you confirm anything.
        </p>
      </div>
      <button className="btn block" onClick={onSei}><ChainMark chain="sei" size={20} />Claim into my Sei balance</button>
      {privateBase ? (() => {
        const tooSmall = amount < privateBase.minClaim;
        const tooBig = privateBase.maxClaim > 0n && amount > privateBase.maxClaim;
        const blocked = tooSmall || tooBig;
        return (
          <div style={{ display: "grid", gap: 6 }}>
            <button className="btn ghost block" disabled={blocked} onClick={() => onPrivateBase(privateBase)}>
              <ChainMark chain="base" size={20} />Claim privately on Base
            </button>
            <p className="tiny">
              {blocked
                ? tooSmall ? `Private Base claims start at ${usdc(privateBase.minClaim)}.`
                  : `Private Base claims are capped at ${usdc(privateBase.maxClaim)} for now.`
                : "Lands in your private Batin balance on Base Sepolia — same wallet, no Base address or ETH needed. Small network fee only."}
            </p>
          </div>
        );
      })() : null}
      {onPrivateElysium && privateElysium ? (
        <div style={{ display: "grid", gap: 6 }}>
          <button className="btn ghost block" onClick={() => onPrivateElysium(privateElysium)}>
            <ChainMark chain="elysium" size={20} />Claim privately on Elysium
          </button>
          <p className="tiny">
            Lands in your private Batin balance on Elysium testnet — same wallet, no Elysium address or HYPE needed.
            Elysium has no real USDC yet, so you receive MockUSDC (no value) from Batin&apos;s solver inventory. No fee on testnet.
          </p>
        </div>
      ) : null}
      {onPrivateBnb && privateBnb ? (
        <div style={{ display: "grid", gap: 6 }}>
          <button className="btn ghost block" onClick={() => onPrivateBnb(privateBnb)}>
            <ChainMark chain="bnb" size={20} />Claim privately on BNB
          </button>
          <p className="tiny">
            Lands in your private Batin balance on BNB testnet — same wallet, no BNB address or tBNB needed.
            BNB has no real USDC yet, so you receive MockUSDC (no value) from Batin&apos;s solver inventory. No fee on testnet.
          </p>
        </div>
      ) : null}
      {onPrivateCelo && privateCelo ? (
        <div style={{ display: "grid", gap: 6 }}>
          <button className="btn ghost block" onClick={() => onPrivateCelo(privateCelo)}>
            <ChainMark chain="celo" size={20} />Claim privately on Celo
          </button>
          <p className="tiny">
            Lands in your private Batin balance on Celo Sepolia — same wallet, no Celo address or CELO needed.
            You receive real testnet USDC from Batin&apos;s solver inventory. You will see the exact fee before you confirm.
          </p>
        </div>
      ) : null}
      {onPrivateStellar ? (
        <div style={{ display: "grid", gap: 6 }}>
          <button className="btn ghost block" onClick={onPrivateStellar}>
            <ChainMark chain="stellar" size={20} />Claim privately on Stellar
          </button>
          <p className="tiny">
            {stellarNotWired
              ? "Preview: the Stellar pool is live on testnet, but claiming there from this app isn't connected yet. Tap to see exactly where it stands — nothing will be claimed into Sei instead."
              : "Lands in your private Batin balance on Stellar testnet — same wallet, no Stellar address or XLM needed. Small network fee only; you will see it exactly before you confirm."}
          </p>
        </div>
      ) : null}
      {chains.filter((c) => c.enabled && c.available).map((c) => {
        const tooSmall = amount < c.minClaim;
        const tooBig = c.maxClaim > 0n && amount > c.maxClaim;
        const noInventory = amount > c.inventoryAvailable;
        const blocked = tooSmall || tooBig || noInventory;
        return (
          <div key={c.chainId} style={{ display: "grid", gap: 6 }}>
            <button className="btn ghost block" disabled={blocked} onClick={() => onChain(c)}>
              Public {c.name} address
            </button>
            {blocked ? (
              <p className="tiny">
                {tooSmall ? `${c.name} claims start at ${usdc(c.minClaim)}.`
                  : tooBig ? `${c.name} claims are capped at ${usdc(c.maxClaim)} for now.`
                  : `The solver does not hold enough USDC on ${c.name} for this claim right now.`}
              </p>
            ) : (
              <p className="tiny">Paid out publicly to an address you enter. Anyone can see that payment on {c.name}.</p>
            )}
          </div>
        );
      })}
      <p className="tiny">Testnet only. Claiming on another chain means trusting Batin&apos;s solver for part of the journey. You will see exactly what that means, and the exact fee, before you confirm.</p>
    </div>
  );
}

type Phase = "form" | "quoted" | "claiming" | "watching" | "done";

const STATUS_WORDS: Record<string, string> = {
  quoted: "Waiting for your Sei claim to land…",
  claim_seen: "The solver saw your claim on Sei. Preparing your payout…",
  paying: "Your payout is on its way…",
  paid: "Paid.",
  failed: "The payout failed.",
  expired: "This quote expired.",
};

const CCTP_STAGE_WORDS: Record<string, string> = {
  quoted: "Waiting for your Sei claim to land…",
  unshielding: "Solver saw your claim. Moving the USDC out of the Sei pool…",
  unshielded: "USDC is out of the Sei pool. Sending it to Base…",
  burning: "Sending the USDC to Base through Circle…",
  burned: "On its way to Base through Circle. This usually takes under a minute…",
  forwarded: "It reached Base and is being shielded into your private balance…",
  approved: "In your private Base balance.",
};

const ELYSIUM_STAGE_WORDS: Record<string, string> = {
  quoted: "Waiting for your Sei claim to land…",
  minting: "Solver saw your claim. Minting MockUSDC inventory…",
  minted: "MockUSDC ready. Shielding it into your private Elysium balance…",
  shielding: "Shielding MockUSDC into your private Elysium balance…",
  shielded: "Shielded. Waiting for approval…",
  approving: "Approving your private Elysium deposit…",
  approved: "In your private Elysium balance.",
};

const BNB_STAGE_WORDS: Record<string, string> = {
  quoted: "Waiting for your Sei claim to land…",
  minting: "Solver saw your claim. Minting MockUSDC inventory…",
  minted: "MockUSDC ready. Shielding it into your private BNB balance…",
  shielding: "Shielding MockUSDC into your private BNB balance…",
  shielded: "Shielded. Waiting for approval…",
  approving: "Approving your private BNB deposit…",
  approved: "In your private BNB balance.",
};

const CELO_STAGE_WORDS: Record<string, string> = {
  quoted: "Waiting for your Sei claim to land…",
  minting: "Solver saw your claim. Preparing USDC inventory…",
  minted: "USDC ready. Shielding it into your private Celo balance…",
  shielding: "Shielding USDC into your private Celo balance…",
  shielded: "Shielded. Waiting for approval…",
  approving: "Approving your private Celo deposit…",
  approved: "In your private Celo balance.",
};

function statusWords(q: SolverQuote): string {
  if (q.mode === "private-base" && q.cctp && q.status !== "failed" && q.status !== "expired") {
    return CCTP_STAGE_WORDS[q.cctp.stage] ?? STATUS_WORDS[q.status] ?? q.status;
  }
  if (q.mode === "private-elysium" && q.elysium && q.status !== "failed" && q.status !== "expired") {
    return ELYSIUM_STAGE_WORDS[q.elysium.stage] ?? STATUS_WORDS[q.status] ?? q.status;
  }
  if (q.mode === "private-bnb" && q.bnb && q.status !== "failed" && q.status !== "expired") {
    return BNB_STAGE_WORDS[q.bnb.stage] ?? STATUS_WORDS[q.status] ?? q.status;
  }
  if (q.mode === "private-celo" && q.celo && q.status !== "failed" && q.status !== "expired") {
    return CELO_STAGE_WORDS[q.celo.stage] ?? STATUS_WORDS[q.status] ?? q.status;
  }
  return STATUS_WORDS[q.status] ?? q.status;
}

export function SolverClaimPanel({ link, chain, mode = "public", onBack, onUseSei }: {
  link: BLink;
  chain: SolverChain;
  mode?: "public" | "private-base" | "private-elysium" | "private-bnb" | "private-celo";
  onBack: () => void;
  onUseSei: () => void;
}) {
  const priv = mode !== "public";
  const elysium = mode === "private-elysium";
  const bnb = mode === "private-bnb";
  const celo = mode === "private-celo";
  const mock = elysium || bnb;
  const mockName = bnb ? "BNB" : "Elysium";
  const base = mode === "private-base";
  const w = useWallet();
  const op = useOp();
  const client = useMemo(solverClient, []);
  const [dest, setDest] = useState("");
  const [quote, setQuote] = useState<SolverQuote | null>(null);
  const [phase, setPhase] = useState<Phase>("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimStatus, setClaimStatus] = useState<string | null>(null);
  const [claimLanded, setClaimLanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const abortRef = useRef<AbortController | null>(null);

  // Keep the expiry countdown honest while a quote is on screen.
  useEffect(() => {
    if (phase !== "quoted") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const destProblem = dest.trim() ? evmAddressProblem(dest, "base") : null;
  const destOk = dest.trim() !== "" && destProblem === null;
  const quoteExpired = quote ? isSolverQuoteExpired(quote, now) : false;
  const secondsLeft = quote ? Math.max(0, Math.floor((Date.parse(quote.expiresAt) - now) / 1000)) : 0;

  async function getQuote() {
    if (!client || (priv ? !w.address : !destOk)) return;
    setBusy(true); setError(null);
    try {
      const q = celo
        ? await client.createPrivateCeloQuote({ batinAddress: w.address!, amount: link.amount })
        : bnb
        ? await client.createPrivateBnbQuote({ batinAddress: w.address!, amount: link.amount })
        : elysium
        ? await client.createPrivateElysiumQuote({ batinAddress: w.address!, amount: link.amount })
        : priv
        ? await client.createPrivateBaseQuote({ chainId: chain.chainId, batinAddress: w.address!, amount: link.amount })
        : await client.createQuote({ chainId: chain.chainId, destinationAddress: dest.trim(), amount: link.amount });
      setQuote(q); setNow(Date.now()); setPhase("quoted");
    } catch (e) {
      setError(e instanceof SolverError ? e.message : explain(e).message);
    } finally { setBusy(false); }
  }

  async function confirm() {
    if (!client || !quote || !w.wallet || quoteExpired) return;
    setError(null); setClaimStatus(null); setPhase("claiming");
    let relayer;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; }
    catch { setError("The testnet sponsor is unavailable, so the claim can't be submitted right now. Nothing was claimed."); setPhase("quoted"); return; }

    const res = await op.run(
      [
        { id: "find", label: "Find the payment in the pool" },
        { id: "prove", label: "Prove the claim on this device" },
        { id: "submit", label: "Claim privately on Sei, into the solver's address" },
        { id: "payout", label: celo ? "Shield USDC into your private Celo balance" : mock ? `Shield MockUSDC into your private ${mockName} balance` : base ? "Move it to your private Base balance" : `Wait for the payout on ${chain.name}` },
      ],
      async (report) => {
        const claim = await claimLinkForSolver(w.wallet!, relayer, link, quote, report);
        if (claim.status !== "claimed-to-solver") return { claim, final: null as SolverQuote | null };
        setClaimLanded(true);
        report("payout", "active");
        setPhase("watching");
        const ac = new AbortController();
        abortRef.current = ac;
        try {
          const final = await client.pollQuote(quote.id, {
            signal: ac.signal,
            timeoutMs: 5 * 60_000,
            onUpdate: (q) => setQuote(q),
          });
          report("payout", final.status === "paid" ? "done" : "error");
          return { claim, final };
        } catch (e) {
          // The Sei claim already landed; only the watching stopped. Keep the
          // quote on screen so the payout can still be checked.
          report("payout", "error");
          if (e instanceof SolverError && e.quote) setQuote(e.quote);
          throw e;
        }
      },
    );
    setPhase("done");
    if (!res) return; // op.view shows the error; quote stays on screen below
    setClaimStatus(res.claim.status);
    if (res.final) setQuote(res.final);
    if (res.claim.status === "claimed-to-solver") {
      await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: res.claim.hash, note: celo ? "claimed privately on Celo" : mock ? `claimed privately on ${mockName}` : base ? "claimed privately on Base" : undefined });
      w.refresh();
      if (base && res.final?.status === "paid") w.syncBase().catch(() => {});
      if (elysium && res.final?.status === "paid") w.syncElysium().catch(() => {});
      if (bnb && res.final?.status === "paid") w.syncBnb().catch(() => {});
      if (celo && res.final?.status === "paid") w.syncCelo().catch(() => {});
    }
  }

  const trustCopy = quote ? (celo ? (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong> Batin runs this solver. When you confirm, your {usdc(quote.amount)} is
        claimed privately on Sei into Batin&apos;s solver address, and the solver shields {usdc(quote.payoutAmount)} of real
        Celo Sepolia USDC from its own inventory into your private Batin balance on Celo. This leg is the solver&apos;s own
        move, not a bridge — for it you trust Batin&apos;s solver, and there is no automatic refund if it does not happen.
        Testnet only, so no real money is at stake.</p>
      <p>What stays private: the shielded deposit on Celo shows the amount publicly, but the note itself hides
        that it is yours — only your wallet can see and spend it. The solver learns the amount, your Batin address and the timing.
        It does not learn who sent this link, and the sender does not learn you claimed on Celo. The Celo pool is small on
        testnet, so this hides you among few people for now.</p>
      {quote.trustDisclosure ? <p>{quote.trustDisclosure}</p> : null}
    </div>
  ) : mock ? (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong> {mockName} testnet has no real USDC, so you will receive
        MockUSDC, which has <strong>no value</strong>. Batin runs this solver. When you confirm, your {usdc(quote.amount)} is
        claimed privately on Sei into Batin&apos;s solver address, and the solver shields {formatUsdcAmount(quote.payoutAmount)} MockUSDC
        from its own testnet inventory into your private Batin balance on {mockName}. {mockName} is not connected to Circle,
        so this leg is the solver&apos;s own move, not a bridge — for it you trust Batin&apos;s solver, and there is no
        automatic refund if it does not happen. Testnet only, so no real money is at stake.</p>
      <p>What stays private: the shielded deposit on {mockName} shows the amount publicly, but the note itself hides
        that it is yours. The solver learns the amount, your Batin address and the timing. It does not learn who sent
        this link, and the sender does not learn you claimed on {mockName}. The {mockName} pool is small on testnet, so
        this hides you among few people for now.</p>
      {quote.trustDisclosure ? <p>{quote.trustDisclosure}</p> : null}
    </div>
  ) : base ? (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong> Batin runs this solver. When you confirm, your {usdc(quote.amount)} is
        claimed privately on Sei into Batin&apos;s solver address. The solver then moves it to Base through Circle
        (USDC&apos;s issuer) and shields {usdc(quote.payoutAmount)} into your private Batin balance on Base Sepolia.
        For that middle leg you trust Batin&apos;s solver to do it correctly — this is not trustless, and there is no
        automatic refund if it does not. Testnet only, so no real money is at stake.</p>
      <p>What stays private: the shielded deposit on Base shows the amount publicly, but the note itself hides
        that it is yours — only your wallet can see and spend it. Circle sees the amount and timing of the move
        to Base, and the solver learns the amount, your Batin address and the timing. Neither learns who sent
        this link, and the sender does not learn you claimed on Base. The Base pool is small on testnet, so
        this hides you among few people for now.</p>
    </div>
  ) : (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong> Batin runs this solver. When you confirm, your {usdc(quote.amount)} is
        claimed privately on Sei into Batin&apos;s solver address, and from that moment you trust Batin to send {usdc(quote.payoutAmount)} to
        your address on {chain.name}. This is not trustless, and there is no automatic refund if the payout does not happen.
        Testnet only, so no real money is at stake.</p>
      <p>The solver learns the amount, the destination chain and address, and the timing. It does not learn who sent
        this link, and the sender does not learn your destination. The payout on {chain.name} is a normal public USDC
        transfer, so a fresh address there keeps it harder to link back to you.</p>
    </div>
  )) : null;

  if (phase === "done" && quote?.status === "paid") {
    const hash = celo ? (quote.celo?.txs.shield ?? quote.payoutTxHash) : mock ? ((bnb ? quote.bnb?.txs.shield : quote.elysium?.txs.shield) ?? quote.payoutTxHash) : base ? (quote.cctp?.forwardTxHash ?? quote.payoutTxHash) : quote.payoutTxHash;
    const txLink = quote.explorerUrl && hash
      ? `${quote.explorerUrl.replace(/\/$/, "")}/tx/${hash}` : null;
    return (
      <div className="result">
        <Success />
        <p className="big">{celo
          ? `${usdc(quote.payoutAmount)} is in your private Celo balance.`
          : mock
          ? `${formatUsdcAmount(quote.payoutAmount)} MockUSDC is in your private ${mockName} balance.`
          : base
          ? `${usdc(quote.payoutAmount)} is in your private Base balance.`
          : `${usdc(quote.payoutAmount)} landed on ${chain.name}.`}</p>
        <p className="muted">
          {celo
            ? "Same wallet, Celo side. Open your wallet to see it under USDC · Celo — you can send from there or withdraw it to a public Celo address."
            : mock
            ? `Same wallet, ${mockName} side. MockUSDC has no value. Open your wallet to see it under Private ${mockName} balance — you can send from there or withdraw to a public ${mockName} address.`
            : base
            ? "Same wallet, Base side. Open your wallet to see it under Private Base balance — you can withdraw it to a public Base address from there."
            : `Sent to ${short(quote.destinationAddress)}. The Sei side stayed private; this payout is public on ${chain.name}.`}
          {txLink ? <> <a href={txLink} target="_blank" rel="noreferrer">View the {celo ? "Celo" : mock ? mockName : base ? "Base" : "payout"} transaction</a></> : null}
        </p>
        <Link href="/app" className="btn block">Open your wallet</Link>
      </div>
    );
  }

  if (phase === "done" && claimStatus === "already-claimed") {
    return (
      <div className="result">
        <p className="big">Already claimed.</p>
        <p className="muted">Someone opened this link first, or the sender took it back. The solver was not paid anything, and no payout is coming.</p>
        <Link href="/app" className="btn ghost block">Go to the wallet</Link>
      </div>
    );
  }

  if (phase === "done" && claimStatus === "not-found") {
    return (
      <div className="result">
        <p className="big">Not in the pool yet.</p>
        <p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Nothing was claimed. Wait a moment, then try again — you may need a fresh quote.</p>
        <button className="btn block" onClick={() => { setClaimStatus(null); setPhase("form"); setQuote(null); }}>Try again</button>
        <button className="btn ghost block" onClick={onUseSei}>Claim into my Sei balance instead</button>
      </div>
    );
  }

  if (phase === "done" && quote && (quote.status === "failed" || quote.status === "expired")) {
    return (
      <div className="result">
        <p className="big">{quote.status === "failed" ? "The payout failed." : "This quote expired."}</p>
        <p className="muted">
          {quote.status === "failed"
            ? `Your Sei claim landed, but the solver could not pay out on ${chain.name}. Keep this quote reference and contact Batin: ${quote.id}.`
            : `The quote ran out before the payout completed. If your Sei claim already landed, keep this quote reference and contact Batin: ${quote.id}.`}
        </p>
        <Link href="/app" className="btn ghost block">Go to the wallet</Link>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="field">
        <p className="label">{celo ? "Claim privately on Celo" : mock ? `Claim privately on ${mockName}` : base ? "Claim privately on Base" : `Claim on ${chain.name}`}</p>
        {celo ? (
          <p className="help">
            This lands in your private Batin balance on Celo Sepolia — the same wallet you are using now.
            No Celo address, no CELO, nothing to enter. You receive real testnet USDC from Batin&apos;s solver
            inventory; you will see the exact fee before you confirm.
          </p>
        ) : mock ? (
          <p className="help">
            This lands in your private Batin balance on {mockName} testnet — the same wallet you are using now.
            No {mockName} address, no gas token, nothing to enter. {mockName} has no real USDC yet, so you receive MockUSDC,
            which has no value. No fee on testnet; you will see the exact amounts before you confirm.
          </p>
        ) : base ? (
          <p className="help">
            This lands in your private Batin balance on Base Sepolia — the same wallet you are using now.
            No Base address, no ETH, nothing to enter. The only fee is Circle&apos;s actual cost of moving
            the USDC to Base (about 0.06 USDC); you will see the exact fee before you confirm.
          </p>
        ) : (
        <p className="help">
          Enter the {chain.name} address that should receive the USDC. Use a fresh address you control —
          one you have not used for anything that names you — because the payout there is public.
          Double-check it: a payout to the wrong address cannot be pulled back.
        </p>
        )}
        {!priv ? <input
          className="input mono" value={dest} onChange={(e) => { setDest(e.target.value); if (phase === "quoted") { setPhase("form"); setQuote(null); } }}
          placeholder="0x…" autoComplete="off" autoCapitalize="off" spellCheck={false}
          aria-label={`${chain.name} destination address`} disabled={phase === "claiming" || phase === "watching"}
        /> : null}
        {!priv && destProblem ? <p className="field err" role="alert">{destProblem}</p> : null}
      </div>

      {error ? (
        <div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{error}</p></div>
      ) : null}

      {phase === "form" ? (
        <>
          <button className="btn block" disabled={(priv ? !w.address : !destOk) || busy} onClick={getQuote}>
            {busy ? (base ? "Pricing the move to Base… this can take about 20 seconds" : "Asking the solver…") : "Get a quote"}
          </button>
          <button className="btn ghost block" onClick={onBack}>Back</button>
          <p className="tiny">Getting a quote claims nothing. You will see the fee and decide before anything moves.</p>
        </>
      ) : null}

      {quote && phase !== "form" ? (
        <>
          <dl className="kv">
            <dt>You claim on Sei</dt><dd>{usdc(quote.amount)}</dd>
            <dt>{celo || mock ? "Fee" : base ? "Fee (Circle's move to Base)" : "Solver fee"}</dt><dd>{usdc(quote.fee)}</dd>
            <dt>{celo ? "Into your private Celo balance" : mock ? `Into your private ${mockName} balance` : base ? "Into your private Base balance" : `You receive on ${chain.name}`}</dt><dd>{mock ? `${formatUsdcAmount(quote.payoutAmount)} MockUSDC (no value)` : usdc(quote.payoutAmount)}</dd>
            <dt>To</dt><dd className="mono">{celo ? "your private Celo balance" : mock ? `your private ${mockName} balance` : base ? "your private Base balance" : short(quote.destinationAddress)}</dd>
            {phase === "quoted" ? <><dt>Quote holds for</dt><dd>{quoteExpired ? "expired" : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`}</dd></> : null}
            {phase === "watching" || phase === "claiming" ? <><dt>Status</dt><dd>{statusWords(quote)}</dd></> : null}
          </dl>
          {phase === "quoted" ? trustCopy : null}
          {op.view}
          {phase === "quoted" && quoteExpired ? (
            <>
              <p className="help">This quote has expired, so it can&apos;t be claimed against. Nothing has moved.</p>
              <button className="btn block" disabled={busy} onClick={getQuote}>{busy ? "Asking the solver…" : "Get a fresh quote"}</button>
              <button className="btn ghost block" onClick={onBack}>Back</button>
            </>
          ) : phase === "quoted" ? (
            <>
              <button className="btn block" onClick={confirm}>{celo ? "Confirm — claim privately on Celo" : mock ? `Confirm — claim privately on ${mockName}` : base ? "Confirm — claim privately on Base" : `Confirm and claim on ${chain.name}`}</button>
              <button className="btn ghost block" onClick={onBack}>Back</button>
            </>
          ) : phase === "done" && claimLanded ? (
            // Claim landed but watching stopped (timeout or error in op.view).
            <div style={{ display: "grid", gap: 8 }}>
              <p className="help">
                Your Sei claim landed. {celo
                  ? "The shield into Celo may still finish — check your private Celo balance in the wallet in a minute."
                  : mock
                  ? `The shield into ${mockName} may still finish — check your private ${mockName} balance in the wallet in a minute.`
                  : base
                  ? "The move to Base may still finish — check your private Base balance in the wallet in a minute."
                  : `The payout may still arrive at ${short(quote.destinationAddress)} on ${chain.name} — check that address.`}
                Keep this quote reference: {quote.id}.
              </p>
              <Link href="/app" className="btn ghost block">Go to the wallet</Link>
            </div>
          ) : phase === "done" ? (
            // Proving or submitting failed before anything landed (see op.view).
            <div style={{ display: "grid", gap: 8 }}>
              <p className="help">Nothing was claimed, and the solver was not paid. You can try again — you may need a fresh quote — or claim into your Sei balance instead.</p>
              <button className="btn block" onClick={() => { setPhase("form"); setQuote(null); setClaimStatus(null); }}>Try again</button>
              <button className="btn ghost block" onClick={onUseSei}>Claim into my Sei balance instead</button>
            </div>
          ) : (
            <p className="tiny" aria-live="polite">Keep this screen open while it finishes. Quote reference: {quote.id}</p>
          )}
        </>
      ) : null}
    </div>
  );
}
