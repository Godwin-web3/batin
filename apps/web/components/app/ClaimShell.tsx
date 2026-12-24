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
import { useClaim, useBaseClaim, useElysiumClaim, useBnbClaim, useCeloClaim, useRobinhoodClaim } from "./Screens";
import { Top, Success, Skeleton } from "./ui";
import { fmt, isBaseLink, isElysiumLink, isBnbLink, isCeloLink, isRobinhoodLink } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, BASE_NETWORK, ELYSIUM_NETWORK, BNB_NETWORK, CELO_NETWORK, ROBINHOOD_NETWORK, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, chainAssets, chainAsset, chainAssetSymbol, isAssetId, type AssetId, type ChainKey } from "@/lib/config";
import { IconWarn } from "./icons";

/** Why a link can't be claimed here, naming what the chain's pool holds. */
function chainLinkBad(chain: ChainKey, label: string, tokenId: bigint): string {
  const held = chainAssets(chain).filter((a) => !a.hidden).map((a) => a.symbol).join(" and ");
  const id = Number(tokenId);
  if (isAssetId(id) && !chainAsset(chain, id)) {
    return `This link pays ${ASSETS[id].symbol}, which the ${label} pool doesn't hold yet. On ${label}, Batin holds ${held}. It will not be claimed as another asset instead.`;
  }
  return `This ${label} link names an asset or pool Batin doesn't handle yet. On ${label}, only ${held} links into the Batin pool can be claimed here.`;
}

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
  const robinhoodClaim = useRobinhoodClaim(link);
  const [robinhoodDest, setRobinhoodDest] = useState<"undecided" | "public">("undecided");
  const [robinhoodTo, setRobinhoodTo] = useState("");
  const started = useRef(false);
  // A Base link (Base Sepolia pool, USDC) claims on Base, never onto Sei,
  // and never automatically: the receiver picks where it lands first.
  const baseLink = !!link && !bad && isBaseLink(link);
  // An Elysium link (Elysium testnet pool, USDC) claims on Elysium only,
  // never onto Sei, never automatically. USDC has no value.
  const elysiumLink = !!link && !bad && isElysiumLink(link);
  const bnbLink = !!link && !bad && isBnbLink(link);
  // A Celo link (Celo Sepolia pool, real USDC) claims on Celo only, never
  // onto Sei, never automatically.
  const celoLink = !!link && !bad && isCeloLink(link);
  const robinhoodLink = !!link && !bad && isRobinhoodLink(link);
  // Cross-chain solver (testnet prototype): only for USDC links, and only
  // when a solver URL is configured. SEI links and unconfigured builds keep
  // the existing claim flow exactly as it was.
  const solverPossible = !!SOLVER_URL && !!link && !bad && !baseLink && !elysiumLink && !bnbLink && !celoLink && !robinhoodLink && link.chainId === BigInt(NETWORK.chainId) && link.tokenId === ASSET_USDC;
  // Private Stellar claiming (preview flag): same USDC Sei links. Offered
  // whether or not a solver is configured, and — like the solver choices —
  // its mere presence stops the auto-claim: the receiver picks, always.
  const stellarPossible = STELLAR_ENABLED && !!link && !bad && !baseLink && !elysiumLink && !bnbLink && !celoLink && !robinhoodLink && link.chainId === BigInt(NETWORK.chainId) && link.tokenId === ASSET_USDC;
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
        if (!STELLAR_ENABLED) setBad("This is a Stellar link. Stellar claiming isn't enabled in this build, so it can't be claimed here. And it will not be claimed into Sei instead.");
        else if (any.link.pool !== "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5") setBad("This Stellar link is for a different pool than this app.");
        else if (!chainAsset("stellar", Number(any.link.tokenId))) setBad(chainLinkBad("stellar", "Stellar", any.link.tokenId));
        setStellarLink({ link: any.link, url: h });
        return;
      }
      const l = any.link;
      const seiLink = l.chainId === BigInt(NETWORK.chainId) && l.pool.toLowerCase() === CONTRACTS.pool.toLowerCase();
      if (isBaseLink(l)) { /* Base USDC link: claimed on Base below, on an explicit tap. */ }
      else if (isElysiumLink(l)) {
        if (!ELYSIUM_ENABLED) setBad("This is an Elysium link. Elysium claiming isn't enabled in this build, so it can't be claimed here. And it will not be claimed into Sei instead.");
      }
      else if (isBnbLink(l)) {
        if (!BNB_ENABLED) setBad("This is a BNB link. BNB claiming isn't enabled in this build, so it can't be claimed here. And it will not be claimed into Sei instead.");
      }
      else if (isCeloLink(l)) {
        if (!CELO_ENABLED) setBad("This is a Celo link. Celo claiming isn't enabled in this build, so it can't be claimed here. And it will not be claimed into Sei instead.");
      }
      else if (isRobinhoodLink(l)) {
        if (!ROBINHOOD_ENABLED) setBad("This is a Robinhood link. Robinhood claiming isn't enabled in this build, so it can't be claimed here. And it will not be claimed into Sei instead.");
      }
      else if (l.chainId === BigInt(ROBINHOOD_NETWORK.chainId)) setBad(chainLinkBad("robinhood", "Robinhood", l.tokenId));
      else if (l.chainId === BigInt(CELO_NETWORK.chainId)) setBad(chainLinkBad("celo", "Celo", l.tokenId));
      else if (l.chainId === BigInt(BNB_NETWORK.chainId)) setBad(chainLinkBad("bnb", "BNB", l.tokenId));
      else if (l.chainId === BigInt(ELYSIUM_NETWORK.chainId)) setBad(chainLinkBad("elysium", "Elysium", l.tokenId));
      else if (l.chainId === BigInt(BASE_NETWORK.chainId)) setBad(chainLinkBad("base", "Base", l.tokenId));
      else if (!seiLink) setBad("This link is for a different network or pool than this app.");
      else if (!chainAsset("sei", Number(l.tokenId))) setBad(chainLinkBad("sei", "Sei", l.tokenId));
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
    if (baseLink || elysiumLink || bnbLink || celoLink || robinhoodLink) return;
    started.current = true; start();
  }, [w.phase, link, bad, start, solverPossible, stellarPossible, dest, baseLink, elysiumLink, bnbLink, celoLink, robinhoodLink]);

  const linkChain: ChainKey = baseLink ? "base" : elysiumLink ? "elysium" : bnbLink ? "bnb" : celoLink ? "celo" : robinhoodLink ? "robinhood" : "sei";
  const a = link ? Number(link.tokenId) : 1;
  const amount = stellarLink
    ? `${fmtStellar(stellarLink.link.amount)} ${chainAssetSymbol("stellar", Number(stellarLink.link.tokenId))}`
    : link && isAssetId(a) ? `${fmt(link.amount, a)} ${chainAssetSymbol(linkChain, a)}${a === 4 ? " (naira, not dollars)" : ""}` : "";

  if (ob === "restore" && w.phase !== "ready") return <div className="app"><RestoreFlow onDone={() => setOb("welcome")} onBack={() => setOb("welcome")} /></div>;

  let body: React.ReactNode;
  if (gone) body = (
    <div className="screen">
      <h2>Open the link again</h2>
      <p className="intro">The link&apos;s secret leaves the address bar once it opens. Open the original link again.</p>
      <Link href="/app" className="btn ghost block">Go to the wallet</Link>
    </div>
  );
  else if (bad) body = <div className="screen"><h2>Can&apos;t use this link</h2><div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{bad}</p></div><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>;
  else if ((!link && !stellarLink) || w.phase === "loading") body = <div className="screen"><div className="gift"><Skeleton w={120} h={120} r={16} /><div style={{ display: "grid", gap: 10 }}><Skeleton w="6rem" h={12} /><Skeleton w="9rem" h={30} r={8} /></div></div><p className="tiny" aria-live="polite">Reading the link…</p></div>;
  else if (w.phase === "none") {
    return <div className="app"><Top title="Payment link" /><div className="app-col">
          <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Someone sent you</p><p className="gift-amt">{amount}</p></div></div>
          {baseLink ? <p className="intro">This link pays out on Base, not Sei.</p> : null}
          {elysiumLink ? <p className="intro">This link pays out on Elysium, not Sei. USDC has no value.</p> : null}
          {bnbLink ? <p className="intro">This link pays out on BNB, not Sei. USDC has no value.</p> : null}
          {celoLink ? <p className="intro">This link pays out on Celo, not Sei.</p> : null}
          {robinhoodLink ? <p className="intro">This link pays out on Robinhood, not Sei. USDG is test money.</p> : null}
          {stellarLink ? <p className="intro">This link pays out on Stellar, not Sei.</p> : null}
          {stellarPossible ? <p className="intro">You&apos;ll choose Sei or Stellar after setup{stellarNotWired ? " (Stellar claiming isn't connected yet)" : ""}.</p> : null}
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
              <p className="muted">{baseClaim.res.hash ? <a href={baseTxUrl(baseClaim.res.hash)}>View the Base transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : baseClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Base address.</p>
              <p className="muted">{baseClaim.res.hash ? <a href={baseTxUrl(baseClaim.res.hash)}>View the withdrawal on Basescan</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : baseClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed. The withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Base balance. Withdraw it from Home. {baseClaim.res.claimHash ? <a href={baseTxUrl(baseClaim.res.claimHash)}>View the claim on Basescan</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : baseClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened it first, or the sender took it back. Nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : baseClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Base pool yet.</p><p className="muted">Wait a moment and try again.</p>
              <button className="btn block" onClick={() => baseClaim.reset()}>Try again</button></div>
          ) : baseClaim.op.error && !baseClaim.op.running ? (
            <button className="btn block" onClick={() => baseClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : baseDest === "public" ? (
        <>
          <p className="intro">The withdrawal to this address is public. Use a fresh one.</p>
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
          <p className="intro">Choose where it lands on Base.</p>
          <button className="btn block" onClick={() => baseClaim.startPrivate()}>Claim into my private Base balance</button>
          <p className="help">Stays private. You receive exactly this amount — claiming is free, no gas needed. Batin sponsors your first claim in the beta.</p>
          <button className="btn ghost block" onClick={() => setBaseDest("public")}>Claim to a public Base address</button>
          <p className="help">The withdrawal is public, and the network fee comes out of the amount. Claiming privately above is free and exact.</p>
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
              <p className="muted">{elysiumClaim.res.hash ? <a href={elysiumTxUrl(elysiumClaim.res.hash)}>View the Elysium transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : elysiumClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Elysium address.</p>
              <p className="muted">{elysiumClaim.res.hash ? <a href={elysiumTxUrl(elysiumClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : elysiumClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed. The withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Elysium balance. Withdraw it from Home. {elysiumClaim.res.claimHash ? <a href={elysiumTxUrl(elysiumClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : elysiumClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened it first, or the sender took it back. Nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : elysiumClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Elysium pool yet.</p><p className="muted">Wait a moment and try again.</p>
              <button className="btn block" onClick={() => elysiumClaim.reset()}>Try again</button></div>
          ) : elysiumClaim.op.error && !elysiumClaim.op.running ? (
            <button className="btn block" onClick={() => elysiumClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : elysiumDest === "public" ? (
        <>
          <p className="intro">The withdrawal to this address is public. Use a fresh one.</p>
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
          <p className="intro">Choose where it lands on Elysium.</p>
          <button className="btn block" onClick={() => elysiumClaim.startPrivate()}>Claim into my private Elysium balance</button>
          <p className="help">Stays private. You receive exactly this amount — claiming is free, no gas needed. Batin sponsors your first claim in the beta.</p>
          <button className="btn ghost block" onClick={() => setElysiumDest("public")}>Claim to a public Elysium address</button>
          <p className="help">The withdrawal is public, and the network fee comes out of the amount. Claiming privately above is free and exact.</p>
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
              <p className="muted">{bnbClaim.res.hash ? <a href={bnbTxUrl(bnbClaim.res.hash)}>View the BNB transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : bnbClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your BNB address.</p>
              <p className="muted">{bnbClaim.res.hash ? <a href={bnbTxUrl(bnbClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : bnbClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed. The withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private BNB balance. Withdraw it from Home. {bnbClaim.res.claimHash ? <a href={bnbTxUrl(bnbClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : bnbClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened it first, or the sender took it back. Nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : bnbClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the BNB pool yet.</p><p className="muted">Wait a moment and try again.</p>
              <button className="btn block" onClick={() => bnbClaim.reset()}>Try again</button></div>
          ) : bnbClaim.op.error && !bnbClaim.op.running ? (
            <button className="btn block" onClick={() => bnbClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : bnbDest === "public" ? (
        <>
          <p className="intro">The withdrawal to this address is public. Use a fresh one.</p>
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
          <p className="intro">Choose where it lands on BNB.</p>
          <button className="btn block" onClick={() => bnbClaim.startPrivate()}>Claim into my private BNB balance</button>
          <p className="help">Stays private. You receive exactly this amount — claiming is free, no gas needed. Batin sponsors your first claim in the beta.</p>
          <button className="btn ghost block" onClick={() => setBnbDest("public")}>Claim to a public BNB address</button>
          <p className="help">The withdrawal is public, and the network fee comes out of the amount. Claiming privately above is free and exact.</p>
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
              <p className="muted">{celoClaim.res.hash ? <a href={celoTxUrl(celoClaim.res.hash)}>View the Celo transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : celoClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Celo address.</p>
              <p className="muted">{celoClaim.res.hash ? <a href={celoTxUrl(celoClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : celoClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed. The withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Celo balance. Withdraw it from Home. {celoClaim.res.claimHash ? <a href={celoTxUrl(celoClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : celoClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened it first, or the sender took it back. Nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : celoClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Celo pool yet.</p><p className="muted">Wait a moment and try again.</p>
              <button className="btn block" onClick={() => celoClaim.reset()}>Try again</button></div>
          ) : celoClaim.op.error && !celoClaim.op.running ? (
            <button className="btn block" onClick={() => celoClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : celoDest === "public" ? (
        <>
          <p className="intro">The withdrawal to this address is public. Use a fresh one.</p>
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
          <p className="intro">Choose where it lands on Celo.</p>
          <button className="btn block" onClick={() => celoClaim.startPrivate()}>Claim into my private Celo balance</button>
          <p className="help">Stays private. You receive exactly this amount — claiming is free, no gas needed. Batin sponsors your first claim in the beta.</p>
          <button className="btn ghost block" onClick={() => setCeloDest("public")}>Claim to a public Celo address</button>
          <p className="help">The withdrawal is public, and the network fee comes out of the amount. Claiming privately above is free and exact.</p>
        </>
      )}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  else if (robinhoodLink && link) body = (
    <div className="screen">
      <div className="gift"><img src="/art/claim.webp" width={120} height={120} alt="" /><div><p className="label">Payment link · Robinhood</p><h2 className="gift-amt">{amount}</h2></div></div>
      {robinhoodClaim.op.steps ? (
        <>
          {robinhoodClaim.op.view}
          {robinhoodClaim.res?.status === "claimed" ? (
            <div className="result">
              <Success />
              <p className="big">It&apos;s yours, privately on Robinhood.</p>
              <p className="muted">{robinhoodClaim.res.hash ? <a href={robinhoodTxUrl(robinhoodClaim.res.hash)}>View the Robinhood transaction</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : robinhoodClaim.res?.status === "withdrawn" ? (
            <div className="result">
              <Success />
              <p className="big">Sent to your Robinhood address.</p>
              <p className="muted">{robinhoodClaim.res.hash ? <a href={robinhoodTxUrl(robinhoodClaim.res.hash)}>View the withdrawal</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : robinhoodClaim.res?.status === "claimed-not-withdrawn" ? (
            <div className="result">
              <p className="big">Claimed. The withdrawal didn&apos;t go through.</p>
              <p className="muted">Your {amount} is safe in your private Robinhood balance. Withdraw it from Home. {robinhoodClaim.res.claimHash ? <a href={robinhoodTxUrl(robinhoodClaim.res.claimHash)}>View the claim</a> : null}</p>
              <Link href="/app" className="btn block">Open your wallet</Link>
            </div>
          ) : robinhoodClaim.res?.status === "already-claimed" ? (
            <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened it first, or the sender took it back. Nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
          ) : robinhoodClaim.res?.status === "not-found" ? (
            <div className="result"><p className="big">Not in the Robinhood pool yet.</p><p className="muted">Wait a moment and try again.</p>
              <button className="btn block" onClick={() => robinhoodClaim.reset()}>Try again</button></div>
          ) : robinhoodClaim.op.error && !robinhoodClaim.op.running ? (
            <button className="btn block" onClick={() => robinhoodClaim.reset()}>Back to the choices</button>
          ) : null}
        </>
      ) : robinhoodDest === "public" ? (
        <>
          <p className="intro">The withdrawal to this address is public. Use a fresh one.</p>
          <div className="field">
            <label htmlFor="robinhood-to">To (Robinhood address)</label>
            <input id="robinhood-to" className="input mono" placeholder="0x…" value={robinhoodTo} onChange={(e) => setRobinhoodTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setRobinhoodTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
          </div>
          {robinhoodClaim.res?.status === "bad-address" ? <p className="field err" role="alert">{robinhoodClaim.res?.message ?? "That address is not valid. Nothing has been claimed yet."}</p> : null}
          <button className="btn block" disabled={!robinhoodTo.trim()} onClick={() => robinhoodClaim.startPublic(robinhoodTo)}>Claim and withdraw to this address</button>
          <button className="btn ghost block" onClick={() => setRobinhoodDest("undecided")}>Back</button>
        </>
      ) : (
        <>
          <p className="intro">Choose where it lands on Robinhood.</p>
          <button className="btn block" onClick={() => robinhoodClaim.startPrivate()}>Claim into my private Robinhood balance</button>
          <p className="help">Stays private. You receive exactly this amount — claiming is free, no gas needed. Batin sponsors your first claim in the beta.</p>
          <button className="btn ghost block" onClick={() => setRobinhoodDest("public")}>Claim to a public Robinhood address</button>
          <p className="help">The withdrawal is public, and the network fee comes out of the amount. Claiming privately above is free and exact.</p>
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
      <p className="help">You receive exactly this amount. Claiming is free — no gas needed. Batin sponsors your first claim in the beta.</p>
      {op.view}
      {res?.status === "claimed" ? (
        <div className="result">
          <Success />
          <p className="big">It&apos;s yours, privately.</p>
          <p className="muted">{res.hash ? <a href={txUrl(res.hash)}>View the transaction</a> : null}</p>
          <Link href="/app" className="btn block">Open your wallet</Link>
        </div>
      ) : res?.status === "already-claimed" ? (
        <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened it first, or the sender took it back. Nothing was spent.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
      ) : res?.status === "not-found" ? (
        <div className="result"><p className="big">Not in the pool yet.</p><p className="muted">Wait a moment and try again.</p>
          <button className="btn block" onClick={() => start()}>Try again</button></div>
      ) : res?.status === "wrong-network" ? (
        <div className="result"><p className="big">Wrong network.</p><p className="muted">This link is for a different pool.</p></div>
      ) : op.error && !op.running ? <button className="btn block" onClick={() => start()}>Try again</button> : null}
      <p className="tiny">Testnet funds only. A link works once; the first claim wins.</p>
    </div>
  );
  return <div className="app"><Top title="Payment link" /><div className="app-col"><main id="main">{body}</main></div></div>;
}
