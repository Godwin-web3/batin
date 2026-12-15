"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { parseLink, ASSET_USDC, type Link as BLink, type SolverChain } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { SolverClaimPanel, SolverDestinationChoice, SolverUnavailable, useSolverChains } from "./SolverClaim";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow } from "./Start";
import { useClaim } from "./Screens";
import { Top, Success, Skeleton } from "./ui";
import { fmt } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, SOLVER_URL, txUrl, type AssetId } from "@/lib/config";
import { IconWarn } from "./icons";

export function ClaimShell() {
  const w = useWallet();
  const [link, setLink] = useState<BLink | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [ob, setOb] = useState<"welcome" | "restore">("welcome");
  const read = useRef(false);
  const { op, res, start } = useClaim(link);
  const started = useRef(false);
  // Cross-chain solver (testnet prototype): only for USDC links, and only
  // when a solver URL is configured. SEI links and unconfigured builds keep
  // the existing claim flow exactly as it was.
  const solverPossible = !!SOLVER_URL && !!link && !bad && link.tokenId === ASSET_USDC;
  const { chains: solverChains, settled: solverSettled, unavailable: solverUnavailable, checking: solverChecking, reason: solverReason, retry: retrySolver } = useSolverChains(solverPossible);
  const [dest, setDest] = useState<"undecided" | "sei" | "solver">("undecided");
  const [solverChain, setSolverChain] = useState<SolverChain | null>(null);
  const [solverMode, setSolverMode] = useState<"public" | "private-base">("public");

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const h = location.hash;
    // Strip the secret from the address bar and history immediately (Spec 10.3).
    if (h) history.replaceState(history.state, "", location.pathname);
    if (!h || h.length < 2) { setGone(true); return; }
    try {
      const l = parseLink(h);
      if (l.chainId !== BigInt(NETWORK.chainId) || l.pool.toLowerCase() !== CONTRACTS.pool.toLowerCase()) setBad("This link is for a different network or pool than this app.");
      else if (l.tokenId !== 1n && l.tokenId !== 2n) setBad("This link names an asset Batin doesn't know.");
      setLink(l);
    } catch { setBad("This isn't a complete Batin link. Ask the sender to share it again."); }
  }, []);

  useEffect(() => {
    if (w.phase !== "ready" || !link || bad || started.current) return;
    // When a solver is configured for a USDC link, NEVER auto-claim: the
    // receiver must first see the destination choice, or — if the solver
    // can't be reached — the plain "couldn't be reached, nothing claimed"
    // screen. Only their explicit "Claim into my Sei balance" tap (dest
    // "sei") starts the existing Sei flow. SEI links and builds with no
    // solver configured keep the original auto-claim exactly as before.
    if (solverPossible && dest !== "sei") return;
    started.current = true; start();
  }, [w.phase, link, bad, start, solverPossible, dest]);

  const a = link ? (Number(link.tokenId) as AssetId) : 1;
  const amount = link && (a === 1 || a === 2) ? `${fmt(link.amount, a)} ${ASSETS[a].symbol}` : "";

  if (ob === "restore" && w.phase === "none") return <div className="app"><RestoreFlow onDone={() => setOb("welcome")} onBack={() => setOb("welcome")} /></div>;

  let body: React.ReactNode;
  if (gone) body = (
    <div className="screen">
      <h2>Open the link again</h2>
      <p className="intro">For safety, the app removes a link&apos;s secret from the address bar as soon as it opens, so reloading this page can&apos;t claim it. Open the original link from your message to continue.</p>
      <Link href="/app" className="btn ghost block">Go to the wallet</Link>
    </div>
  );
  else if (bad) body = <div className="screen"><h2>Can&apos;t use this link</h2><div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{bad}</p></div><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>;
  else if (!link || w.phase === "loading") body = <div className="screen"><div className="gift"><Skeleton w={120} h={120} r={16} /><div style={{ display: "grid", gap: 10 }}><Skeleton w="6rem" h={12} /><Skeleton w="9rem" h={30} r={8} /></div></div><p className="tiny" aria-live="polite">Reading the link…</p></div>;
  else if (w.phase === "none") {
    return <div className="app"><Top title="Payment link" /><div className="app-col">
          <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Someone sent you</p><p className="gift-amt">{amount}</p></div></div>
          <StartFlow context="claim" onWallet={(how) => w.create(how)} onRestore={() => setOb("restore")} />
        </div></div>;
  } else if (w.phase === "locked") return <div className="app"><Unlock /></div>;
  else if (solverPossible && dest === "solver" && solverChain && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link</p><h2 className="gift-amt">{amount}</h2></div></div>
      <SolverClaimPanel
        link={link}
        chain={solverChain}
        mode={solverMode}
        onBack={() => { setDest("undecided"); setSolverChain(null); retrySolver(); }}
        onUseSei={() => setDest("sei")}
      />
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (solverPossible && dest === "undecided" && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link</p><h2 className="gift-amt">{amount}</h2></div></div>
      {!solverSettled ? (
        <p className="tiny" aria-live="polite">Checking whether this can also be claimed on another chain… Nothing has been claimed yet.</p>
      ) : solverUnavailable ? (
        <SolverUnavailable
          amount={link.amount}
          checking={solverChecking}
          reason={solverReason}
          onRetry={retrySolver}
          onSei={() => setDest("sei")}
        />
      ) : (
        <SolverDestinationChoice
          chains={solverChains}
          amount={link.amount}
          onSei={() => setDest("sei")}
          onChain={(c) => { setSolverChain(c); setSolverMode("public"); setDest("solver"); }}
          onPrivateBase={(c) => { setSolverChain(c); setSolverMode("private-base"); setDest("solver"); }}
        />
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link</p><h2 className="gift-amt">{amount}</h2></div></div>
      {op.view}
      {res?.status === "claimed" ? (
        <div className="result">
          <Success />
          <p className="big">It&apos;s yours, privately.</p>
          <p className="muted">The claim went on-chain as two tags and two hashes; nobody can see what it held or who claimed it. {res.hash ? <a href={txUrl(res.hash)}>View the transaction</a> : null}</p>
          <Link href="/app" className="btn block">Open your wallet</Link>
        </div>
      ) : res?.status === "already-claimed" ? (
        <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened this link first, or the sender took it back. Nothing was added to your balance, and nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
      ) : res?.status === "not-found" ? (
        <div className="result"><p className="big">Not in the pool yet.</p><p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Wait a moment and try again.</p>
          <button className="btn block" onClick={() => start()}>Try again</button></div>
      ) : res?.status === "wrong-network" ? (
        <div className="result"><p className="big">Wrong network.</p><p className="muted">This link is for a different pool.</p></div>
      ) : op.error && !op.running ? <button className="btn block" onClick={() => start()}>Try again</button> : null}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  return <div className="app"><Top title="Payment link" /><div className="app-col"><main id="main">{body}</main></div></div>;
}
