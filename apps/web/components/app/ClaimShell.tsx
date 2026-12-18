"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { parseAnyLink, ASSET_USDC, type Link as BLink, type SolverChain, type StellarLink } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { SolverClaimPanel, SolverDestinationChoice, SolverUnavailable, useSolverChains } from "./SolverClaim";
import { StellarClaimPanel, StellarLinkClaimPanel } from "./Stellar";
import { fmtStellar } from "@/lib/wallet/stellar-adapter";
import { getStellarAdapter } from "@/lib/wallet/stellar-adapter";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow } from "./Start";
import { useClaim, useBaseClaim, useElysiumClaim, useBnbClaim, useCeloClaim } from "./Screens";
import { Top, Success, Skeleton } from "./ui";
import { fmt, isBaseLink, isElysiumLink, isBnbLink, isCeloLink } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, BASE_NETWORK, ELYSIUM_NETWORK, BNB_NETWORK, CELO_NETWORK, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, type AssetId } from "@/lib/config";
import { IconWarn } from "./icons";

export function ClaimShell() {
  const w = useWallet();
  const [link, setLink] = useState<BLink | null>(null);
  const [stellarLink, setStellarLink] = useState<{ link: StellarLink; url: string } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [ob, setOb] = useState<"welcome" | "restore">("welcome");
  const read = useRef(false);
  const { op, res, start } = useClaim(link);
  const baseClaim = useBaseClaim(link);
  const [baseDest, setBaseDest] = useState<"undecided" | "public">("undecided");
  const [baseTo, setBaseTo] = useState("");
  const elysiumClaim = useElysiumClaim(link);
  const [elysiumDest, setElysiumDest] = useState<"undecided" | "public">("undecided");
  const [elysiumTo, setElysiumTo] = useState("");
  const bnbClaim = useBnbClaim(link);
  const [bnbDest, setBnbDest] = useState<"undecided" | "public">("undecided");
  const [bnbTo, setBnbTo] = useState("");
  const celoClaim = useCeloClaim(link);
  const [celoDest, setCeloDest] = useState<"undecided" | "public">("undecided");
  const [celoTo, setCeloTo] = useState("");
  const started = useRef(false);
  // A Base link (Base Sepolia pool, USDC) claims on Base, never onto Sei,
  // and never automatically: the receiver picks where it lands first.
  const baseLink = !!link && !bad && isBaseLink(link);
  // An Elysium link (Elysium testnet pool, MockUSDC) claims on Elysium only,
  // never onto Sei, never automatically. MockUSDC has no value.
  const elysiumLink = !!link && !bad && isElysiumLink(link);
  const bnbLink = !!link && !bad && isBnbLink(link);
  // A Celo link (Celo Sepolia pool, real USDC) claims on Celo only, never
  // onto Sei, never automatically.
  const celoLink = !!link && !bad && isCeloLink(link);
  // Cross-chain solver (testnet prototype): only for USDC links, and only
  // when a solver URL is configured. SEI links and unconfigured builds keep
  // the existing claim flow exactly as it was.
  const solverPossible = !!SOLVER_URL && !!link && !bad && !baseLink && !elysiumLink && !bnbLink && !celoLink && link.chainId === BigInt(NETWORK.chainId) && link.tokenId === ASSET_USDC;
  // Private Stellar claiming (preview flag): same USDC Sei links. Offered
  // whether or not a solver is configured, and — like the solver choices —
  // its mere presence stops the auto-claim: the receiver picks, always.
  const stellarPossible = STELLAR_ENABLED && !!link && !bad && !baseLink && !elysiumLink && !bnbLink && !celoLink && link.chainId === BigInt(NETWORK.chainId) && link.tokenId === ASSET_USDC;
  const stellarNotWired = !getStellarAdapter().wired;
  const { chains: solverChains, settled: solverSettled, unavailable: solverUnavailable, checking: solverChecking, reason: solverReason, retry: retrySolver } = useSolverChains(solverPossible);
  const [dest, setDest] = useState<"undecided" | "sei" | "solver" | "stellar">("undecided");
  const [solverChain, setSolverChain] = useState<SolverChain | null>(null);
  const [solverMode, setSolverMode] = useState<"public" | "private-base" | "private-elysium" | "private-bnb" | "private-celo">("public");

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const h = location.hash;
    // Strip the secret from the address bar and history immediately (Spec 10.3).
    if (h) history.replaceState(history.state, "", location.pathname);
    if (!h || h.length < 2) { setGone(true); return; }
    try {
      const any = parseAnyLink(h);
      if (any.kind === "stellar") {
        // s1 link: claims into private Stellar balance only, never Sei.
        if (!STELLAR_ENABLED) setBad("This is a Stellar link. Stellar claiming isn't enabled in this build, so it can't be claimed here — and it will not be claimed into Sei instead.");
        else if (any.link.pool !== "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5") setBad("This Stellar link is for a different pool than this app.");
        else if (any.link.tokenId !== 1n && any.link.tokenId !== 2n) setBad("This Stellar link names an asset Batin doesn't know.");
        setStellarLink({ link: any.link, url: h });
        return;
      }
      const l = any.link;
      const seiLink = l.chainId === BigInt(NETWORK.chainId) && l.pool.toLowerCase() === CONTRACTS.pool.toLowerCase();
      if (isBaseLink(l)) { /* Base USDC link: claimed on Base below, on an explicit tap. */ }
      else if (isElysiumLink(l)) {
        if (!ELYSIUM_ENABLED) setBad("This is an Elysium link. Elysium claiming isn't enabled in this build, so it can't be claimed here — and it will not be claimed into Sei instead.");
      }
      else if (isBnbLink(l)) {
        if (!BNB_ENABLED) setBad("This is a BNB link. BNB claiming isn't enabled in this build, so it can't be claimed here — and it will not be claimed into Sei instead.");
      }
      else if (isCeloLink(l)) {
        if (!CELO_ENABLED) setBad("This is a Celo link. Celo claiming isn't enabled in this build, so it can't be claimed here — and it will not be claimed into Sei instead.");
      }
      else if (l.chainId === BigInt(CELO_NETWORK.chainId)) setBad("This Celo link names an asset or pool Batin doesn't handle yet. On Celo, only USDC links into the Batin pool can be claimed here.");
      else if (l.chainId === BigInt(BNB_NETWORK.chainId)) setBad("This BNB link names an asset or pool Batin doesn't handle yet. On BNB, only MockUSDC links into the Batin pool can be claimed here.");
      else if (l.chainId === BigInt(ELYSIUM_NETWORK.chainId)) setBad("This Elysium link names an asset or pool Batin doesn't handle yet. On Elysium, only MockUSDC links into the Batin pool can be claimed here.");
      else if (l.chainId === BigInt(BASE_NETWORK.chainId)) setBad("This Base link names an asset or pool Batin doesn't handle yet. On Base, only USDC links into the Batin pool can be claimed here.");
      else if (!seiLink) setBad("This link is for a different network or pool than this app.");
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
    if ((solverPossible || stellarPossible) && dest !== "sei") return;
    // Base links are never auto-claimed: private Base balance or a public
    // Base address is the receiver's explicit choice.
    if (baseLink || elysiumLink || bnbLink || celoLink) return;
    started.current = true; start();
  }, [w.phase, link, bad, start, solverPossible, stellarPossible, dest, baseLink, elysiumLink, bnbLink, celoLink]);

  const a = link ? (Number(link.tokenId) as AssetId) : 1;
  const amount = stellarLink
    ? `${fmtStellar(stellarLink.link.amount)} ${stellarLink.link.tokenId === 1n ? "XLM" : "USDC"}`
     : (elysiumLink || bnbLink) && link ? `${fmt(link.amount, 2)} MockUSDC`
    : link && (a === 1 || a === 2) ? `${fmt(link.amount, a)} ${ASSETS[a].symbol}` : "";

  if (ob === "restore" && w.phase !== "ready") return <div className="app"><RestoreFlow onDone={() => setOb("welcome")} onBack={() => setOb("welcome")} /></div>;

  let body: React.ReactNode;
  if (gone) body = (
    <div className="screen">
      <h2>Open the link again</h2>
      <p className="intro">For safety, the app removes a link&apos;s secret from the address bar as soon as it opens, so reloading this page can&apos;t claim it. Open the original link from your message to continue.</p>
      <Link href="/app" className="btn ghost block">Go to the wallet</Link>
    </div>
  );
  else if (bad) body = <div className="screen"><h2>Can&apos;t use this link</h2><div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{bad}</p></div><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>;
  else if ((!link && !stellarLink) || w.phase === "loading") body = <div className="screen"><div className="gift"><Skeleton w={120} h={120} r={16} /><div style={{ display: "grid", gap: 10 }}><Skeleton w="6rem" h={12} /><Skeleton w="9rem" h={30} r={8} /></div></div><p className="tiny" aria-live="polite">Reading the link…</p></div>;
  else if (w.phase === "none") {
    return <div className="app"><Top title="Payment link" /><div className="app-col">
          <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Someone sent you</p><p className="gift-amt">{amount}</p></div></div>
          {baseLink ? <p className="intro">This link holds USDC in Batin&apos;s Base Sepolia pool. Claiming lands on Base — into a private Base balance, or out to a public Base address — not on Sei. Nothing is claimed until you choose.</p> : null}
          {elysiumLink ? <p className="intro">This link holds MockUSDC in Batin&apos;s Elysium testnet pool. MockUSDC has no value. Claiming lands on Elysium — into a private Elysium balance, or out to a public Elysium address — not on Sei. Nothing is claimed until you choose.</p> : null}
          {bnbLink ? <p className="intro">This link holds MockUSDC in Batin&apos;s BNB testnet pool. MockUSDC has no value. Claiming lands on BNB — into a private BNB balance, or out to a public BNB address — not on Sei. Nothing is claimed until you choose.</p> : null}
          {celoLink ? <p className="intro">This link holds USDC in Batin&apos;s Celo Sepolia pool. Claiming lands on Celo — into a private Celo balance, or out to a public Celo address — not on Sei. Nothing is claimed until you choose.</p> : null}
          {stellarLink ? <p className="intro">This link holds funds in Batin&apos;s Stellar testnet pool. After you set up your wallet it claims into your private Stellar balance — never onto Sei. Nothing is claimed until you tap.</p> : null}
          {stellarPossible ? <p className="intro">After you set up your wallet you&apos;ll choose where this lands — your private Sei balance, or privately on Stellar{stellarNotWired ? " (preview: Stellar claiming isn't connected yet)" : ""}. Nothing is claimed until you choose; it never lands on Sei by itself.</p> : null}
          <StartFlow context="claim" onWallet={(how) => w.create(how)} onRestore={() => setOb("restore")} />
        </div></div>;
  } else if (w.phase === "locked") return <div className="app"><Unlock onRestoreDifferent={() => setOb("restore")} /></div>;
  else if (stellarLink && !bad) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link · Stellar</p><h2 className="gift-amt">{amount}</h2></div></div>
      <StellarLinkClaimPanel linkUrl={stellarLink.url} amountLabel={amount} />
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (baseLink && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link · Base</p><h2 className="gift-amt">{amount}</h2></div></div>
      {baseClaim.op.steps ? (
        <>
          {baseClaim.op.view}
          {baseClaim.res?.status === "claimed" ? (
            <div className="result">
              <Success />
              <p className="big">It&apos;s yours, privately on Base.</p>
              <p className="muted">It landed in your private Base balance. On-chain the claim reads as two tags and two hashes; the Base pool is small for now, so it hides you among few people. {baseClaim.res.hash ? <a href={baseTxUrl(baseClaim.res.hash)}>View the Base transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : baseClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Base address.</p>
              <p className="muted">The claim itself stayed private; the withdrawal out is public — recipient and amount — like any withdrawal. {baseClaim.res.hash ? <a href={baseTxUrl(baseClaim.res.hash)}>View the withdrawal on Basescan</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : baseClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed — the withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Base balance; nothing was lost. Withdraw it from the private Base balance card on the home screen whenever you like. {baseClaim.res.claimHash ? <a href={baseTxUrl(baseClaim.res.claimHash)}>View the claim on Basescan</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : baseClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened this link first, or the sender took it back. Nothing was added to your balance, and nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : baseClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Base pool yet.</p><p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Wait a moment and try again.</p>
              <button className="btn block" onClick={() => baseClaim.reset()}>Try again</button></div>
          ) : baseClaim.op.error && !baseClaim.op.running ? (
            <button className="btn block" onClick={() => baseClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : baseDest === "public" ? (
        <>
          <p className="intro">This claims the link into your private Base balance first, then withdraws the full {amount} to a public Base address — two proofs, both sponsored by Batin on testnet, so you need no Base ETH. The withdrawal itself is public: recipient and amount. Use a fresh address.</p>
          <div className="field">
            <label htmlFor="base-to">To (Base address)</label>
            <input id="base-to" className="input mono" placeholder="0x…" value={baseTo} onChange={(e) => setBaseTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setBaseTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
          </div>
          {baseClaim.res?.status === "bad-address" ? <p className="field err" role="alert">{baseClaim.res?.message ?? "That address is not valid. Nothing has been claimed yet."}</p> : null}
          <button className="btn block" disabled={!baseTo.trim()} onClick={() => baseClaim.startPublic(baseTo)}>Claim and withdraw to this address</button>
          <button className="btn ghost block" onClick={() => setBaseDest("undecided")}>Back</button>
        </>
      ) : (
        <>
          <p className="intro">This link holds USDC in Batin&apos;s Base Sepolia pool. Nothing has been claimed yet — choose where it lands. Claiming onto Sei isn&apos;t available for Base links yet, so your Sei balance is untouched either way.</p>
          <button className="btn block" onClick={() => baseClaim.startPrivate()}>Claim into my private Base balance</button>
          <p className="help">Stays private, and you can send or withdraw from there later. Batin sponsors the Base gas on testnet, so you need no Base wallet or ETH. The Base pool is small for now, so this hides you among few people.</p>
          <button className="btn ghost block" onClick={() => setBaseDest("public")}>Claim to a public Base address</button>
          <p className="help">Two steps: claim privately, then withdraw the full amount out. The withdrawal is public.</p>
        </>
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (elysiumLink && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link · Elysium</p><h2 className="gift-amt">{amount}</h2></div></div>
      {elysiumClaim.op.steps ? (
        <>
          {elysiumClaim.op.view}
          {elysiumClaim.res?.status === "claimed" ? (
            <div className="result">
              <Success />
              <p className="big">It&apos;s yours, privately on Elysium.</p>
              <p className="muted">It landed in your private Elysium balance. MockUSDC has no value. The Elysium pool is small for now, so it hides you among few people. {elysiumClaim.res.hash ? <a href={elysiumTxUrl(elysiumClaim.res.hash)}>View the Elysium transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : elysiumClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Elysium address.</p>
              <p className="muted">The claim itself stayed private; the withdrawal out is public — recipient and amount. MockUSDC has no value. {elysiumClaim.res.hash ? <a href={elysiumTxUrl(elysiumClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : elysiumClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed — the withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Elysium balance; nothing was lost. Withdraw it from the private Elysium balance card on the home screen whenever you like. {elysiumClaim.res.claimHash ? <a href={elysiumTxUrl(elysiumClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : elysiumClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened this link first, or the sender took it back. Nothing was added to your balance, and nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : elysiumClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Elysium pool yet.</p><p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Wait a moment and try again.</p>
              <button className="btn block" onClick={() => elysiumClaim.reset()}>Try again</button></div>
          ) : elysiumClaim.op.error && !elysiumClaim.op.running ? (
            <button className="btn block" onClick={() => elysiumClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : elysiumDest === "public" ? (
        <>
          <p className="intro">This claims the link into your private Elysium balance first, then withdraws the full {amount} to a public Elysium address — two proofs, both sponsored by Batin on testnet, so you need no HYPE. The withdrawal itself is public: recipient and amount. Use a fresh address. MockUSDC has no value.</p>
          <div className="field">
            <label htmlFor="elysium-to">To (Elysium address)</label>
            <input id="elysium-to" className="input mono" placeholder="0x…" value={elysiumTo} onChange={(e) => setElysiumTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setElysiumTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
          </div>
          {elysiumClaim.res?.status === "bad-address" ? <p className="field err" role="alert">{elysiumClaim.res?.message ?? "That address is not valid. Nothing has been claimed yet."}</p> : null}
          <button className="btn block" disabled={!elysiumTo.trim()} onClick={() => elysiumClaim.startPublic(elysiumTo)}>Claim and withdraw to this address</button>
          <button className="btn ghost block" onClick={() => setElysiumDest("undecided")}>Back</button>
        </>
      ) : (
        <>
          <p className="intro">This link holds MockUSDC in Batin&apos;s Elysium testnet pool. MockUSDC has no value — there is no real USDC on Elysium testnet yet. Nothing has been claimed yet — choose where it lands. Claiming onto Sei isn&apos;t available for Elysium links, so your Sei balance is untouched either way.</p>
          <button className="btn block" onClick={() => elysiumClaim.startPrivate()}>Claim into my private Elysium balance</button>
          <p className="help">Stays private, and you can send or withdraw from there later. Batin sponsors the Elysium gas on testnet, so you need no Elysium wallet or HYPE. The Elysium pool is small for now, so this hides you among few people.</p>
          <button className="btn ghost block" onClick={() => setElysiumDest("public")}>Claim to a public Elysium address</button>
          <p className="help">Two steps: claim privately, then withdraw the full amount out. The withdrawal is public.</p>
        </>
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (bnbLink && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link · BNB</p><h2 className="gift-amt">{amount}</h2></div></div>
      {bnbClaim.op.steps ? (
        <>
          {bnbClaim.op.view}
          {bnbClaim.res?.status === "claimed" ? (
            <div className="result">
              <Success />
              <p className="big">It&apos;s yours, privately on BNB.</p>
              <p className="muted">It landed in your private BNB balance. MockUSDC has no value. The BNB pool is small for now, so it hides you among few people. {bnbClaim.res.hash ? <a href={bnbTxUrl(bnbClaim.res.hash)}>View the BNB transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : bnbClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your BNB address.</p>
              <p className="muted">The claim itself stayed private; the withdrawal out is public — recipient and amount. MockUSDC has no value. {bnbClaim.res.hash ? <a href={bnbTxUrl(bnbClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : bnbClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed — the withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private BNB balance; nothing was lost. Withdraw it from the private BNB balance card on the home screen whenever you like. {bnbClaim.res.claimHash ? <a href={bnbTxUrl(bnbClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : bnbClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened this link first, or the sender took it back. Nothing was added to your balance, and nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : bnbClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the BNB pool yet.</p><p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Wait a moment and try again.</p>
              <button className="btn block" onClick={() => bnbClaim.reset()}>Try again</button></div>
          ) : bnbClaim.op.error && !bnbClaim.op.running ? (
            <button className="btn block" onClick={() => bnbClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : bnbDest === "public" ? (
        <>
          <p className="intro">This claims the link into your private BNB balance first, then withdraws the full {amount} to a public BNB address — two proofs, both sponsored by Batin on testnet, so you need no tBNB. The withdrawal itself is public: recipient and amount. Use a fresh address. MockUSDC has no value.</p>
          <div className="field">
            <label htmlFor="bnb-to">To (BNB address)</label>
            <input id="bnb-to" className="input mono" placeholder="0x…" value={bnbTo} onChange={(e) => setBnbTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setBnbTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
          </div>
          {bnbClaim.res?.status === "bad-address" ? <p className="field err" role="alert">{bnbClaim.res?.message ?? "That address is not valid. Nothing has been claimed yet."}</p> : null}
          <button className="btn block" disabled={!bnbTo.trim()} onClick={() => bnbClaim.startPublic(bnbTo)}>Claim and withdraw to this address</button>
          <button className="btn ghost block" onClick={() => setBnbDest("undecided")}>Back</button>
        </>
      ) : (
        <>
          <p className="intro">This link holds MockUSDC in Batin&apos;s Bnb testnet pool. MockUSDC has no value — there is no real USDC on BNB testnet yet. Nothing has been claimed yet — choose where it lands. Claiming onto Sei isn&apos;t available for Bnb links, so your Sei balance is untouched either way.</p>
          <button className="btn block" onClick={() => bnbClaim.startPrivate()}>Claim into my private BNB balance</button>
          <p className="help">Stays private, and you can send or withdraw from there later. Batin sponsors the BNB gas on testnet, so you need no BNB wallet or HYPE. The BNB pool is small for now, so this hides you among few people.</p>
          <button className="btn ghost block" onClick={() => setBnbDest("public")}>Claim to a public BNB address</button>
          <p className="help">Two steps: claim privately, then withdraw the full amount out. The withdrawal is public.</p>
        </>
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (celoLink && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link · Celo</p><h2 className="gift-amt">{amount}</h2></div></div>
      {celoClaim.op.steps ? (
        <>
          {celoClaim.op.view}
          {celoClaim.res?.status === "claimed" ? (
            <div className="result">
              <Success />
              <p className="big">It&apos;s yours, privately on Celo.</p>
              <p className="muted">It landed in your private Celo balance. The Celo pool is small for now, so it hides you among few people. {celoClaim.res.hash ? <a href={celoTxUrl(celoClaim.res.hash)}>View the Celo transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : celoClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Celo address.</p>
              <p className="muted">The claim itself stayed private; the withdrawal out is public — recipient and amount. {celoClaim.res.hash ? <a href={celoTxUrl(celoClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : celoClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed — the withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Celo balance; nothing was lost. Withdraw it from the USDC · Celo card on the home screen whenever you like. {celoClaim.res.claimHash ? <a href={celoTxUrl(celoClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : celoClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened this link first, or the sender took it back. Nothing was added to your balance, and nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : celoClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Celo pool yet.</p><p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Wait a moment and try again.</p>
              <button className="btn block" onClick={() => celoClaim.reset()}>Try again</button></div>
          ) : celoClaim.op.error && !celoClaim.op.running ? (
            <button className="btn block" onClick={() => celoClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : celoDest === "public" ? (
        <>
          <p className="intro">This claims the link into your private Celo balance first, then withdraws the full {amount} to a public Celo address — two proofs, both sponsored by Batin on testnet, so you need no CELO. The withdrawal itself is public: recipient and amount. Use a fresh address.</p>
          <div className="field">
            <label htmlFor="celo-to">To (Celo address)</label>
            <input id="celo-to" className="input mono" placeholder="0x…" value={celoTo} onChange={(e) => setCeloTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setCeloTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
          </div>
          {celoClaim.res?.status === "bad-address" ? <p className="field err" role="alert">{celoClaim.res?.message ?? "That address is not valid. Nothing has been claimed yet."}</p> : null}
          <button className="btn block" disabled={!celoTo.trim()} onClick={() => celoClaim.startPublic(celoTo)}>Claim and withdraw to this address</button>
          <button className="btn ghost block" onClick={() => setCeloDest("undecided")}>Back</button>
        </>
      ) : (
        <>
          <p className="intro">This link holds USDC in Batin&apos;s Celo Sepolia pool. Nothing has been claimed yet — choose where it lands. Claiming onto Sei isn&apos;t available for Celo links, so your Sei balance is untouched either way.</p>
          <button className="btn block" onClick={() => celoClaim.startPrivate()}>Claim into my private Celo balance</button>
          <p className="help">Stays private, and you can send or withdraw from there later. Batin sponsors the Celo gas on testnet, so you need no Celo wallet or CELO. The Celo pool is small for now, so this hides you among few people.</p>
          <button className="btn ghost block" onClick={() => setCeloDest("public")}>Claim to a public Celo address</button>
          <p className="help">Two steps: claim privately, then withdraw the full amount out. The withdrawal is public.</p>
        </>
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (stellarPossible && dest === "stellar" && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link</p><h2 className="gift-amt">{amount}</h2></div></div>
      <StellarClaimPanel
        link={link}
        onBack={() => setDest("undecided")}
        onUseSei={() => setDest("sei")}
      />
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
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
          onPrivateStellar={stellarPossible ? () => setDest("stellar") : undefined}
        />
      ) : (
        <SolverDestinationChoice
          chains={solverChains}
          amount={link.amount}
          onSei={() => setDest("sei")}
          onChain={(c) => { setSolverChain(c); setSolverMode("public"); setDest("solver"); }}
          onPrivateBase={(c) => { setSolverChain(c); setSolverMode("private-base"); setDest("solver"); }}
          onPrivateElysium={ELYSIUM_ENABLED ? (c) => { setSolverChain(c); setSolverMode("private-elysium"); setDest("solver"); } : undefined}
          onPrivateBnb={BNB_ENABLED ? (c) => { setSolverChain(c); setSolverMode("private-bnb"); setDest("solver"); } : undefined}
          onPrivateCelo={CELO_ENABLED ? (c) => { setSolverChain(c); setSolverMode("private-celo"); setDest("solver"); } : undefined}
          onPrivateStellar={stellarPossible ? () => setDest("stellar") : undefined}
          stellarNotWired={stellarNotWired}
        />
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (stellarPossible && dest === "undecided" && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link</p><h2 className="gift-amt">{amount}</h2></div></div>
      <SolverDestinationChoice
        chains={[]}
        amount={link.amount}
        onSei={() => setDest("sei")}
        onChain={() => {}}
        onPrivateBase={() => {}}
        onPrivateStellar={() => setDest("stellar")}
        stellarNotWired={stellarNotWired}
      />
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
