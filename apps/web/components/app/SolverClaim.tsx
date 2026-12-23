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
import { Success, short, Info } from "./ui";
import { claimLinkForSolver, explain } from "@/lib/wallet/engine";
import { SOLVER_URL } from "@/lib/config";
import { evmAddressProblem } from "@/lib/wallet/address";
import { explorerTxUrl } from "@/lib/wallet/redirection";
import { verifyPayoutOnChain } from "@/lib/wallet/payout-evidence";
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
          Cross-chain claim isn&apos;t reachable. Nothing was claimed. Try again, or claim on Sei.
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
                : "Private, no gas needed. Small fee."}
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
            Private, no gas needed. Pays MockUSDC, which has no value.
          </p>
        </div>
      ) : null}
      {onPrivateBnb && privateBnb ? (
        <div style={{ display: "grid", gap: 6 }}>
          <button className="btn ghost block" onClick={() => onPrivateBnb(privateBnb)}>
            <ChainMark chain="bnb" size={20} />Claim privately on BNB
          </button>
          <p className="tiny">
            Private, no gas needed. Pays MockUSDC, which has no value.
          </p>
        </div>
      ) : null}
      {onPrivateCelo && privateCelo ? (
        <div style={{ display: "grid", gap: 6 }}>
          <button className="btn ghost block" onClick={() => onPrivateCelo(privateCelo)}>
            <ChainMark chain="celo" size={20} />Claim privately on Celo
          </button>
          <p className="tiny">
            Private, no gas needed. You see the fee first.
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
              ? "Not connected yet. Tap to see where it stands."
              : "Private, no gas needed. You see the fee first."}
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
              <p className="tiny">Public payout to an address you enter.</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

type Phase = "form" | "quoted" | "claiming" | "watching" | "done";

const STATUS_WORDS: Record<string, string> = {
  quoted: "Waiting for your Sei claim to land…",
  claim_seen: "Your claim went through. Moving the money to its new network…",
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
          // Bound to the accepted quote: a polled update with different
          // terms, or "paid" without payout evidence, fails closed.
          const final = await client.pollQuote(quote.id, {
            signal: ac.signal,
            timeoutMs: 5 * 60_000,
            accepted: quote,
            // Paid must verify on-chain before it is shown as paid.
            verifyPayout: verifyPayoutOnChain,
            onUpdate: (q) => setQuote(q),
          });
          report("payout", final.status === "paid" ? "done" : "error");
          return { claim, final };
        } catch (e) {
          // The Sei claim already landed; only the watching stopped. Keep the
          // last validated quote on screen so the payout can still be checked.
          // Never replace it with a quote from a binding-mismatch error.
          report("payout", "error");
          if (e instanceof SolverError && e.code !== "quote_binding_mismatch" && e.quote) setQuote(e.quote);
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
      <p><strong>You trust Batin&apos;s solver for this.</strong> It takes {usdc(quote.amount)} on Sei and pays {usdc(quote.payoutAmount)} into your private Celo balance. There is no automatic refund if it fails.</p>
      <Info label="What the solver sees">
        <p>The solver&apos;s payout is its own move, not a bridge. The shielded deposit on Celo shows the amount, but the note hides that it is yours.</p>
        <p>The solver learns the amount, your Batin address and the timing. It does not learn who sent the link. The Celo pool is small on testnet, so it hides you among few people.</p>
      </Info>
      {quote.trustDisclosure ? <p>{quote.trustDisclosure}</p> : null}
    </div>
  ) : mock ? (
    <div className="notice" role="note">
      <p><strong>You trust Batin&apos;s solver for this.</strong> It takes {usdc(quote.amount)} on Sei and pays {formatUsdcAmount(quote.payoutAmount)} MockUSDC, which has <strong>no value</strong>, into your private {mockName} balance. There is no automatic refund if it fails.</p>
      <Info label="What the solver sees">
        <p>{mockName} has no real USDC and no Circle link, so the payout is the solver&apos;s own move. The shielded deposit shows the amount, but the note hides that it is yours.</p>
        <p>The solver learns the amount, your Batin address and the timing. It does not learn who sent the link. The {mockName} pool is small on testnet.</p>
      </Info>
      {quote.trustDisclosure ? <p>{quote.trustDisclosure}</p> : null}
    </div>
  ) : base ? (
    <div className="notice" role="note">
      <p><strong>You trust Batin&apos;s solver for this.</strong> It takes {usdc(quote.amount)} on Sei and pays {usdc(quote.payoutAmount)} into your private Base balance. There is no automatic refund if it fails.</p>
      <Info label="What the solver sees">
        <p>The solver moves the USDC to Base through Circle, USDC&apos;s issuer, then shields it for you. The shielded deposit shows the amount, but the note hides that it is yours.</p>
        <p>Circle sees the amount and timing. The solver learns the amount, your Batin address and the timing. Neither learns who sent the link. The Base pool is small on testnet.</p>
      </Info>
    </div>
  ) : (
    <div className="notice" role="note">
      <p><strong>You trust Batin&apos;s solver for this.</strong> It takes {usdc(quote.amount)} on Sei and sends {usdc(quote.payoutAmount)} to your {chain.name} address. There is no automatic refund if it fails.</p>
      <Info label="What the solver sees">
        <p>The solver learns the amount, the destination and the timing. It does not learn who sent the link. The payout on {chain.name} is a normal public transfer.</p>
      </Info>
    </div>
  )) : null;

  if (phase === "done" && quote?.status === "paid") {
    const hash = celo ? (quote.celo?.txs.shield ?? quote.payoutTxHash) : mock ? ((bnb ? quote.bnb?.txs.shield : quote.elysium?.txs.shield) ?? quote.payoutTxHash) : base ? (quote.cctp?.forwardTxHash ?? quote.payoutTxHash) : quote.payoutTxHash;
    // Explorer from this build's allowlist only; the solver cannot point
    // the "view transaction" link at a lookalike page.
    const txLink = hash ? explorerTxUrl(quote.chainId, hash, quote.explorerUrl) : null;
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
            ? "It shows on Home under USDC · Celo."
            : mock
            ? `MockUSDC has no value. It shows on Home.`
            : base
            ? "It shows on Home."
            : `Sent to ${short(quote.destinationAddress)}.`}
          {quote.payoutEvidenceVerified ? " Payout verified on-chain." : " Solver-reported payout; check your balance."}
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
        <p className="muted">Someone opened it first, or the sender took it back. Nothing was paid.</p>
        <Link href="/app" className="btn ghost block">Go to the wallet</Link>
      </div>
    );
  }

  if (phase === "done" && claimStatus === "not-found") {
    return (
      <div className="result">
        <p className="big">Not in the pool yet.</p>
        <p className="muted">Nothing was claimed. Wait a moment and try again.</p>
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
            Lands in your private Celo balance. Nothing to enter.
          </p>
        ) : mock ? (
          <p className="help">
            Lands in your private {mockName} balance as MockUSDC, which has no value. Nothing to enter.
          </p>
        ) : base ? (
          <p className="help">
            Lands in your private Base balance. Nothing to enter. The fee is Circle&apos;s cost, about 0.06 USDC.
          </p>
        ) : (
        <p className="help">
          The payout is public, so use a fresh address. Check it: a payout to the wrong address can&apos;t be pulled back.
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
            {busy ? (base ? "Pricing the move to Base… this can take about 20 seconds" : "Getting a price…") : "Get a quote"}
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
              <button className="btn block" disabled={busy} onClick={getQuote}>{busy ? "Getting a price…" : "Get a fresh quote"}</button>
              <button className="btn ghost block" onClick={onBack}>Back</button>
            </>
          ) : phase === "quoted" ? (
            <>
              <button className="btn block" onClick={confirm}>{celo ? "Confirm. Claim privately on Celo" : mock ? `Confirm. Claim privately on ${mockName}` : base ? "Confirm. Claim privately on Base" : `Confirm and claim on ${chain.name}`}</button>
              <button className="btn ghost block" onClick={onBack}>Back</button>
            </>
          ) : phase === "done" && claimLanded ? (
            // Claim landed but watching stopped (timeout or error in op.view).
            <div style={{ display: "grid", gap: 8 }}>
              <p className="help">
                Your Sei claim landed. {celo
                  ? "The shield into Celo may still finish. Check your private Celo balance in the wallet in a minute."
                  : mock
                  ? `The shield into ${mockName} may still finish. Check your private ${mockName} balance in the wallet in a minute.`
                  : base
                  ? "The move to Base may still finish. Check your private Base balance in the wallet in a minute."
                  : `The payout may still arrive at ${short(quote.destinationAddress)} on ${chain.name}. Check that address.`}
                Keep this quote reference: {quote.id}.
              </p>
              <Link href="/app" className="btn ghost block">Go to the wallet</Link>
            </div>
          ) : phase === "done" ? (
            // Proving or submitting failed before anything landed (see op.view).
            <div style={{ display: "grid", gap: 8 }}>
              <p className="help">Nothing was claimed. Try again, or claim on Sei.</p>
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
