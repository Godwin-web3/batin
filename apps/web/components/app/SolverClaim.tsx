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
  SolverClient, SolverError, availableSolverChains, formatUsdcAmount, isSolverQuoteExpired,
  type Link as BLink, type SolverChain, type SolverQuote,
} from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Success, short } from "./ui";
import { claimLinkForSolver, explain } from "@/lib/wallet/engine";
import { SOLVER_URL } from "@/lib/config";
import { IconWarn } from "./icons";

const usdc = (v: bigint) => `${formatUsdcAmount(v)} USDC`;

function solverClient(): SolverClient | null {
  return SOLVER_URL ? new SolverClient(SOLVER_URL) : null;
}

/**
 * Destination chains the solver can pay on right now. `settled` turns true
 * once we know the answer either way. An unreachable solver (or one offering
 * no available chain) settles with an empty list and `unavailable` true:
 * the claim screen then stops and explains, instead of silently claiming
 * into the Sei balance. `retry()` genuinely re-checks the solver.
 */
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
          setChains(availableSolverChains(all));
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
export function SolverUnavailable({ amount, checking, reason, onRetry, onSei }: {
  amount: bigint;
  checking: boolean;
  reason?: string | null;
  onRetry: () => void;
  onSei: () => void;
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
      <button className="btn ghost block" disabled={checking} onClick={onSei}>Claim into my Sei balance instead</button>
    </div>
  );
}

/** The destination choice shown before any claim starts. Sei is the default. */
export function SolverDestinationChoice({ chains, amount, onSei, onChain }: {
  chains: SolverChain[];
  amount: bigint;
  onSei: () => void;
  onChain: (chain: SolverChain) => void;
}) {
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="field">
        <p className="label">Where should it land?</p>
        <p className="help">
          You can claim this {usdc(amount)} into your private Sei balance, as usual. Or Batin&apos;s
          solver can pay it out as USDC on another chain, for a fee. Nothing has been claimed yet.
        </p>
      </div>
      <button className="btn block" onClick={onSei}>Claim into my Sei balance</button>
      {chains.map((c) => {
        const tooSmall = amount < c.minClaim;
        const tooBig = c.maxClaim > 0n && amount > c.maxClaim;
        const noInventory = amount > c.inventoryAvailable;
        const blocked = tooSmall || tooBig || noInventory;
        return (
          <div key={c.chainId} style={{ display: "grid", gap: 6 }}>
            <button className="btn ghost block" disabled={blocked} onClick={() => onChain(c)}>
              Claim on {c.name} instead
            </button>
            {blocked ? (
              <p className="tiny">
                {tooSmall ? `${c.name} claims start at ${usdc(c.minClaim)}.`
                  : tooBig ? `${c.name} claims are capped at ${usdc(c.maxClaim)} for now.`
                  : `The solver does not hold enough USDC on ${c.name} for this claim right now.`}
              </p>
            ) : null}
          </div>
        );
      })}
      <p className="tiny">Testnet only. Claiming on another chain means trusting Batin&apos;s solver to pay out after your Sei claim lands. You will see the exact fee before you confirm.</p>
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

export function SolverClaimPanel({ link, chain, onBack, onUseSei }: {
  link: BLink;
  chain: SolverChain;
  onBack: () => void;
  onUseSei: () => void;
}) {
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

  const destOk = /^0x[0-9a-fA-F]{40}$/.test(dest.trim()) && !/^0x0{40}$/i.test(dest.trim());
  const quoteExpired = quote ? isSolverQuoteExpired(quote, now) : false;
  const secondsLeft = quote ? Math.max(0, Math.floor((Date.parse(quote.expiresAt) - now) / 1000)) : 0;

  async function getQuote() {
    if (!client || !destOk) return;
    setBusy(true); setError(null);
    try {
      const q = await client.createQuote({ chainId: chain.chainId, destinationAddress: dest.trim(), amount: link.amount });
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
        { id: "payout", label: `Wait for the payout on ${chain.name}` },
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
      await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: res.claim.hash });
      w.refresh();
    }
  }

  const trustCopy = quote ? (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong> Batin runs this solver. When you confirm, your {usdc(quote.amount)} is
        claimed privately on Sei into Batin&apos;s solver address, and from that moment you trust Batin to send {usdc(quote.payoutAmount)} to
        your address on {chain.name}. This is not trustless, and there is no automatic refund if the payout does not happen.
        Testnet only, so no real money is at stake.</p>
      <p>The solver learns the amount, the destination chain and address, and the timing. It does not learn who sent
        this link, and the sender does not learn your destination. The payout on {chain.name} is a normal public USDC
        transfer, so a fresh address there keeps it harder to link back to you.</p>
    </div>
  ) : null;

  if (phase === "done" && quote?.status === "paid") {
    const txLink = quote.explorerUrl && quote.payoutTxHash
      ? `${quote.explorerUrl.replace(/\/$/, "")}/tx/${quote.payoutTxHash}` : null;
    return (
      <div className="result">
        <Success />
        <p className="big">{usdc(quote.payoutAmount)} landed on {chain.name}.</p>
        <p className="muted">
          Sent to {short(quote.destinationAddress)}. The Sei side stayed private; this payout is public on {chain.name}.
          {txLink ? <> <a href={txLink} target="_blank" rel="noreferrer">View the payout transaction</a></> : null}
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
        <p className="label">Claim on {chain.name}</p>
        <p className="help">
          Enter the {chain.name} address that should receive the USDC. Use a fresh address you control —
          one you have not used for anything that names you — because the payout there is public.
          Double-check it: a payout to the wrong address cannot be pulled back.
        </p>
        <input
          className="input mono" value={dest} onChange={(e) => { setDest(e.target.value); if (phase === "quoted") { setPhase("form"); setQuote(null); } }}
          placeholder="0x…" autoComplete="off" autoCapitalize="off" spellCheck={false}
          aria-label={`${chain.name} destination address`} disabled={phase === "claiming" || phase === "watching"}
        />
        {dest.trim() && !destOk ? <p className="tiny">That doesn&apos;t look like an EVM address. It should start with 0x and have 40 characters after it.</p> : null}
      </div>

      {error ? (
        <div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{error}</p></div>
      ) : null}

      {phase === "form" ? (
        <>
          <button className="btn block" disabled={!destOk || busy} onClick={getQuote}>
            {busy ? "Asking the solver…" : "Get a quote"}
          </button>
          <button className="btn ghost block" onClick={onBack}>Back</button>
          <p className="tiny">Getting a quote claims nothing. You will see the fee and decide before anything moves.</p>
        </>
      ) : null}

      {quote && phase !== "form" ? (
        <>
          <dl className="kv">
            <dt>You claim on Sei</dt><dd>{usdc(quote.amount)}</dd>
            <dt>Solver fee</dt><dd>{usdc(quote.fee)}</dd>
            <dt>You receive on {chain.name}</dt><dd>{usdc(quote.payoutAmount)}</dd>
            <dt>To</dt><dd className="mono">{short(quote.destinationAddress)}</dd>
            {phase === "quoted" ? <><dt>Quote holds for</dt><dd>{quoteExpired ? "expired" : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`}</dd></> : null}
            {phase === "watching" || phase === "claiming" ? <><dt>Status</dt><dd>{STATUS_WORDS[quote.status] ?? quote.status}</dd></> : null}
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
              <button className="btn block" onClick={confirm}>Confirm and claim on {chain.name}</button>
              <button className="btn ghost block" onClick={onBack}>Back</button>
            </>
          ) : phase === "done" && claimLanded ? (
            // Claim landed but watching stopped (timeout or error in op.view).
            <div style={{ display: "grid", gap: 8 }}>
              <p className="help">
                Your Sei claim landed. The payout may still arrive at {short(quote.destinationAddress)} on {chain.name} —
                check that address, and keep this quote reference: {quote.id}.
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
