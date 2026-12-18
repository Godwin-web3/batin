"use client";
// Private Stellar balance screens (testnet prototype, preview flag).
// Wired through lib/wallet/stellar-adapter.ts: archive+tail balance scan,
// solver private-stellar claim quotes, sponsored sends/s1 claims, Add shield
// from a seed-derived Stellar deposit account. Nothing here ever claims a
// link into Sei on the user's behalf; that is always an explicit tap.
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Link as BLink } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { DepositCard } from "./Deposit";
import { useOp } from "./op";
import { Top, ShareCopy, Success, short, haptic, useToast } from "./ui";
import { IconWarn } from "./icons";
import { fmt, explain, claimLinkToBatinAddress } from "@/lib/wallet/engine";
import { STELLAR_NETWORK, stellarTxUrl } from "@/lib/config";
import {
  getStellarAdapter, fmtStellar, parseStellarAmount, stellarDestinationProblem,
  stellar7ToUsdc6, STELLAR_ASSET_ID,
  type StellarAsset, type StellarClaimQuote, type StellarClaimResult,
  type StellarDestChain, type StellarDestination, type StellarSendQuote, type StellarSendResult, type StellarDepositAccount,
} from "@/lib/wallet/stellar-adapter";

const usdc6 = (v: bigint) => `${fmt(v, 2)} USDC`;
const stellarAmt = (v: bigint, a: StellarAsset) => `${fmtStellar(v)} ${a}`;
const CHAIN_NAME: Record<StellarDestChain, string> = { stellar: "Stellar", sei: "Sei", base: "Base" };

// ------------------------------------------------------------------ trust copy
// Plain words, shown before any confirm, never after. Cross-chain legs are
// solver/relayer-carried and not trustless; the pool is small; testnet only.

export function StellarClaimTrustCopy({ quote }: { quote?: StellarClaimQuote | null }) {
  return (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong> Batin runs the solver and relayer for this.
        When you confirm, your {quote ? usdc6(quote.linkAmount) : "link"} is claimed privately on Sei
        into Batin&apos;s one-time solver address — the link secret never leaves this device. The solver
        then moves the USDC to Stellar through Circle (USDC&apos;s issuer); it lands with Batin&apos;s
        relayer first, who shields {quote ? stellarAmt(quote.payoutAmount, "USDC") : "it"} into your
        private Stellar balance. Between the money reaching Stellar and it being shielded, you trust
        Batin&apos;s relayer to finish the job. This is not trustless, and there is no automatic refund
        if it does not. Testnet only, so no real money is at stake.</p>
      <p>What stays private: the shielded deposit on Stellar shows the amount publicly, but the note
        hides that it is yours — only your wallet can see and spend it. Circle and the solver learn the
        amount and timing; the solver also learns your Batin address. Neither learns who sent this link,
        and the sender does not learn you claimed on Stellar. The Stellar pool is brand new and small,
        so this hides you among very few people for now. Nothing is claimed into your Sei balance unless
        you tap that choice yourself.</p>
    </div>
  );
}

function StellarSendTrustCopy({ quote }: { quote: StellarSendQuote }) {
  const d = quote.destination;
  const cross = d.kind !== "link" && d.chain !== "stellar";
  return (
    <div className="notice" role="note">
      <p><strong>Before you confirm, plainly:</strong>{" "}
        {d.kind === "link"
          ? <>This spends {stellarAmt(quote.amount, quote.asset)} from your private Stellar balance into a claim link. A link is cash: anyone who reads it can claim it, until it&apos;s claimed. Chats keep links in backups, so ask the recipient to open it soon.</>
          : d.kind === "private" && !cross
            ? <>This pays {stellarAmt(quote.payoutAmount, quote.asset)} into their private Stellar balance. On-chain it reads as tags and hashes; the amount and recipient stay hidden, in a pool that is still very small.</>
            : d.kind === "private"
              ? <>Batin runs the solver and relayer for the cross-chain leg. Your {stellarAmt(quote.amount, quote.asset)} leaves the Stellar pool, moves to {CHAIN_NAME[d.chain]} through Circle (USDC&apos;s issuer), lands with Batin&apos;s relayer there, and is shielded into their private {CHAIN_NAME[d.chain]} balance. For that middle leg you trust Batin to finish the job — this is not trustless, and there is no automatic refund if it does not.</>
              : cross
                ? <>Batin runs the solver for the cross-chain leg: your {stellarAmt(quote.amount, quote.asset)} leaves the Stellar pool and {stellarAmt(quote.payoutAmount, quote.asset)} is paid out publicly on {CHAIN_NAME[d.chain]}. For that leg you trust Batin to pay out — this is not trustless, and there is no automatic refund if it does not. The payout itself is public: recipient and amount.</>
                : <>This withdraws {stellarAmt(quote.payoutAmount, quote.asset)} to a public Stellar address. The withdrawal is public — recipient and amount — so use a fresh address. Which notes paid for it stays hidden.</>}
        {" "}Testnet only, unaudited, and the proving key comes from a single-operator test setup.</p>
      {cross ? <p>The solver learns the amount, the destination chain and timing{d.kind === "private" ? ", and their Batin address" : " and address"}. It does not learn your balance or who paid you.</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ balance card
/** Third pool, same seed: USDC/XLM claimed "privately on Stellar" lives here. */
export function StellarBalanceCard({ onSend, onAdd, onWithdraw }: { onSend: () => void; onAdd?: () => void; onWithdraw?: () => void }) {
  const w = useWallet();
  const bal = w.stellarBalance;
  return (
    <section className="balance" aria-label="Private Stellar balance" style={{ display: "grid", gap: 8 }}>
      <div className="vault-head">
        <p className="label">Private Stellar balance</p>
        <button type="button" className="textbtn" onClick={() => w.syncStellar()} disabled={w.stellarSyncing}>
          {w.stellarSyncing ? "Syncing…" : "Sync"}
        </button>
      </div>
      <div className="row">
        <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : bal ? fmtStellar(bal.usdc) : "—"}</span>
        <span className="sym">USDC</span>
      </div>
      {bal && bal.xlm > 0n ? (
        <div className="row">
          <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : fmtStellar(bal.xlm)}</span>
          <span className="sym">XLM</span>
        </div>
      ) : null}
      <p className="tiny">
        {bal
          ? <>On {STELLAR_NETWORK.name}, same wallet. Links claimed privately on Stellar land here; you can send from here to a link, another private balance, or a public address. Testnet only; the Stellar pool is brand new{bal.poolLeaves !== null ? <> — hidden among {bal.poolLeaves.toLocaleString("en-US")} notes</> : null}, so this hides you among very few people for now.</>
          : w.stellarNotWired
            ? <>On {STELLAR_NETWORK.name}, same wallet. The Stellar pool is live on testnet, but this app can&apos;t read or move a Stellar balance yet — so this shows no number rather than a wrong one. Nothing of yours is in there through this app, and claiming a link here is not connected yet either.</>
            : w.stellarSyncError
              ? "Couldn't read the Stellar pool just now. Your money is safe — tap Sync to retry."
              : "Reading the Stellar pool…"}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {onAdd ? <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); onAdd(); }}>Add</button> : null}
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); onSend(); }}>Send</button>
        {onWithdraw ? <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); onWithdraw(); }}>Withdraw</button> : null}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ send from Stellar
type DestKind = "link" | "private" | "public";

export function StellarSendForm({ back, header, withdraw = false }: { back: () => void; header?: React.ReactNode; withdraw?: boolean }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [asset, setAsset] = useState<StellarAsset>("USDC");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<DestKind>(withdraw ? "public" : "link");
  const [chain, setChain] = useState<StellarDestChain>("stellar");
  const [address, setAddress] = useState("");
  const [quote, setQuote] = useState<StellarSendQuote | null>(null);
  const [result, setResult] = useState<StellarSendResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bal = w.stellarBalance;
  const max = bal?.maxSpendable[asset] ?? null;

  const destination = (): StellarDestination =>
    kind === "link" ? { kind: "link" }
      : kind === "private" ? { kind: "private", chain, batinAddress: address.trim() }
        : { kind: "public", chain, address: address.trim() };

  const resetQuote = () => { setQuote(null); setErr(null); };

  const getQuote = async () => {
    setErr(null);
    if (!w.address) return setErr("Wallet is locked.");
    let v: bigint;
    try { v = parseStellarAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    if (max !== null && v > max) {
      return setErr(max === 0n
        ? `You have no ${asset} in your private Stellar balance. Claim a link privately on Stellar first.`
        : `You can send up to ${stellarAmt(max, asset)} in one payment (one payment spends at most two notes).`);
    }
    const problem = stellarDestinationProblem(asset, destination());
    if (problem) return setErr(problem);
    setBusy(true);
    try {
      setQuote(await getStellarAdapter().quoteSendFromStellar({
        ctx: { batinAddress: w.address }, asset, amount: v, destination: destination(),
      }));
    } catch (e) { setErr(explain(e).message); }
    finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!quote || !w.address) return;
    if (Date.parse(quote.expiresAt) <= Date.now()) { setErr("This quote has expired, so it can't be sent against. Nothing has moved — get a fresh quote."); setQuote(null); return; }
    setErr(null);
    const cross = quote.destination.kind !== "link" && quote.destination.chain !== "stellar";
    const defs = [
      { id: "sync", label: "Read the Stellar pool" },
      { id: "prove", label: "Prove the payment on this device" },
      { id: "submit", label: "Submit to the Stellar pool" },
      ...(cross ? [{ id: "cctp", label: `Move it to ${CHAIN_NAME[(quote.destination as { chain: StellarDestChain }).chain]} through Circle` }, { id: "payout", label: "Land it at the destination" }] : []),
      { id: "final", label: "Update your Stellar balance" },
    ];
    const stageMap: Record<string, string> = { sync: "sync", prove: "prove", submit: "submit", cctp: "cctp", shield: "payout", payout: "payout", approval: "final", final: "final", "sei-claim": "submit" };
    const r = await op.run(defs, (rep) => getStellarAdapter().executeSendFromStellar({
      ctx: { batinAddress: w.address! }, quote,
      report: (stage, state, detail) => rep(stageMap[stage] ?? stage, state, detail),
    }));
    if (r) {
      setResult(r);
      if (r.status === "sent") {
        // Activity amounts are Sei-denominated (USDC 6dp); log the amount only
        // when it converts exactly, never a 10x-wrong figure.
        const amt6 = asset === "USDC" ? stellar7ToUsdc6(quote.amount) : null;
        await w.log({
          kind: quote.destination.kind === "link" ? "link" : quote.destination.kind === "public" ? "withdraw" : "payment",
          asset: STELLAR_ASSET_ID[asset], amount: amt6?.toString(),
          hash: r.stellarTxHash, note: "private Stellar balance", chain: "stellar", link: r.linkUrl,
        });
        w.refreshStellar();
      }
    }
  };

  if (op.steps) return (
    <>
      <Top title={withdraw ? "Withdraw" : "Send"} onBack={op.running ? undefined : () => { op.reset(); setResult(null); setQuote(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result?.status === "sent" ? (result.linkUrl ? "Your link is ready" : withdraw ? "Withdrawn" : "Sent from Stellar") : op.error ? (withdraw ? "Withdrawal stopped" : "Payment stopped") : withdraw ? "Withdrawing from Stellar" : "Sending from Stellar"}</h2>
        {op.view}
        {result?.status === "sent" ? (
          <div className="result">
            <Success />
            {result.linkUrl ? (
              <>
                <p className="big">{quote ? stellarAmt(quote.payoutAmount, asset) : ""}, waiting for whoever opens the link.</p>
                <ShareCopy value={result.linkUrl} label="Share link" shareTitle="A private payment for you" toast={say} copyWarning="Copied. Clipboard history keeps copies; share sheet is safer." />
                <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
                  <li>A link is cash. Anyone who reads it can claim it, until it&apos;s claimed.</li>
                  <li>This is a Stellar link: it claims into a private Stellar balance. It does not land on Sei by itself.</li>
                </ul>
              </>
            ) : <p className="big">{quote ? stellarAmt(quote.payoutAmount, asset) : ""} sent{quote?.destination.kind === "private" ? ` into their private ${CHAIN_NAME[quote.destination.chain]} balance` : ""}.</p>}
            {result.stellarTxHash ? <p className="tiny"><a href={stellarTxUrl(result.stellarTxHash)} target="_blank" rel="noreferrer">View the Stellar transaction</a>: you&apos;ll see no amount and no recipient for the private leg. The Stellar pool is small for now, so this hides you among few people.</p> : null}
            <button className="btn ghost block" onClick={back}>Done</button>
          </div>
        ) : result ? (
          <>
            <p className="help">The send {result.status === "expired" ? "quote expired before it landed" : "did not land"}. Check your Stellar balance before trying again, so you don&apos;t pay twice. Quote reference: {result.quoteId}.</p>
            <button className="btn block" onClick={() => { op.reset(); setResult(null); setQuote(null); }}>Back to the form</button>
          </>
        ) : op.error && !op.running ? (
          <button className="btn ghost block" onClick={() => op.reset()}>Back to the form</button>
        ) : null}
      </div></div>
      {toast}
    </>
  );

  return (
    <>
      <Top title={withdraw ? "Withdraw" : "Send"} onBack={back} />
      <div className="app-col"><div className="screen">
        {header}
        {withdraw ? (
          <div className="flow-head"><h2>Withdraw to an external wallet</h2>
          <p className="intro">Move money out of your private Stellar balance to a public Stellar address you control. The payout is public: recipient and amount. You&apos;ll see the exact fee and confirm before anything moves.</p></div>
        ) : null}
        <p className="intro" hidden={withdraw}>Send from your private Stellar balance — as a claim link, into someone&apos;s private Stellar balance, or out to a public Stellar address. Sending from Stellar to Sei or Base isn&apos;t available yet. Nothing moves without your confirm, and you&apos;ll see the exact fee first.</p>
        {w.stellarNotWired ? (
          <div className="notice rubric withicon" role="note">
            <IconWarn width={20} height={20} aria-hidden="true" />
            <p><strong>Stellar is off in this build.</strong> Nothing will be sent.</p>
          </div>
        ) : null}
        <div className="seg" role="group" aria-label="Asset">
          {(["USDC", "XLM"] as StellarAsset[]).map((a) => (
            <button key={a} type="button" aria-pressed={asset === a} onClick={() => { setAsset(a); setAmount(""); if (a === "XLM") setChain("stellar"); resetQuote(); }}>{a}</button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="stellar-amt">Amount</label>
          <div className="inline">
            <input id="stellar-amt" className="input amount" inputMode="decimal" autoComplete="off" placeholder="0" value={amount}
              onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, "")); resetQuote(); }} aria-describedby="stellar-amt-help" />
          </div>
          <p className="help" id="stellar-amt-help">
            {bal ? <>In your private Stellar balance: {stellarAmt(asset === "USDC" ? bal.usdc : bal.xlm, asset)}{max !== null && max > 0n ? <>. One {withdraw ? "withdrawal" : "payment"} can spend up to {stellarAmt(max, asset)}.</> : null}</>
              : "Sync your Stellar balance to see the maximum."}
          </p>
          {max !== null && max > 0n ? <div className="chips"><button type="button" className="chip" onClick={() => { setAmount(fmtStellar(max, 7)); resetQuote(); }}>Max {stellarAmt(max, asset)}</button></div> : null}
        </div>
        {withdraw ? <div className="field"><span className="step-label"><span className="step-n" aria-hidden="true">1</span>Destination external wallet</span></div> : null}
        <div className="seg" role="group" aria-label="Send to" hidden={withdraw}>
          <button type="button" aria-pressed={kind === "link"} onClick={() => { setKind("link"); resetQuote(); }}>As a link</button>
          <button type="button" aria-pressed={kind === "private"} onClick={() => { setKind("private"); resetQuote(); }}>Private balance</button>
          <button type="button" aria-pressed={kind === "public"} onClick={() => { setKind("public"); resetQuote(); }}>Public address</button>
        </div>
        {kind !== "link" ? (
          <>
            <div className="seg" role="group" aria-label="Destination chain" hidden={withdraw}>
              {(["stellar", "sei", "base"] as StellarDestChain[]).map((c) => (
                <button key={c} type="button" aria-pressed={chain === c} disabled={asset === "XLM" && c !== "stellar"}
                  onClick={() => { setChain(c); resetQuote(); }}>{CHAIN_NAME[c]}</button>
              ))}
            </div>
            {asset === "XLM" ? <p className="tiny">XLM can only stay on Stellar. To send to Sei or Base, use USDC.</p> : null}
            <div className="field">
              <label htmlFor="stellar-to">{kind === "private" ? `Recipient (batin1 address, lands privately on ${CHAIN_NAME[chain]})` : `To (public ${CHAIN_NAME[chain]} address)`}</label>
              <textarea id="stellar-to" className="textarea" placeholder={kind === "private" ? "batin1…" : chain === "stellar" ? "G…" : "0x…"}
                value={address} onChange={(e) => { setAddress(e.target.value); resetQuote(); }} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              <div className="chips"><button className="chip" type="button" onClick={async () => { try { setAddress((await navigator.clipboard.readText()).trim()); resetQuote(); } catch { say("Paste isn't allowed here. Long-press the box instead."); } }}>Paste</button></div>
              <p className="help">{kind === "private"
                ? chain === "stellar"
                  ? "Lands in their private Stellar balance, not their Sei or Base one. @names aren't resolved for Stellar sends yet, so you need the address itself."
                  : `Crosses to ${CHAIN_NAME[chain]} and lands in their private ${CHAIN_NAME[chain]} balance. They need no ${CHAIN_NAME[chain]} wallet or gas money to receive it.`
                : "The payout is public — recipient and amount — so use a fresh address they control, and double-check it: a payout to the wrong address cannot be pulled back."}</p>
            </div>
          </>
        ) : (
          <p className="help">Make a link that holds {asset} from your private Stellar balance. Whoever opens it claims into their private Stellar balance — it does not land on Sei by itself, and they don&apos;t need a wallet first.</p>
        )}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {quote ? (
          <>
            <dl className="kv">
              <dt>From your private Stellar balance</dt><dd>{stellarAmt(quote.amount, asset)}</dd>
              <dt>Fee</dt><dd>{quote.fee === 0n ? "none" : stellarAmt(quote.fee, asset)}</dd>
              <dt>{kind === "link" ? "The link holds" : kind === "private" ? `Into their private ${CHAIN_NAME[chain]} balance` : `Paid out on ${CHAIN_NAME[chain]}`}</dt>
              <dd>{stellarAmt(quote.payoutAmount, asset)}</dd>
              <dt>To</dt><dd className="mono">{kind === "link" ? "whoever opens the link" : short(address.trim())}</dd>
            </dl>
            <StellarSendTrustCopy quote={quote} />
            <button className="btn block" onClick={confirm}>{withdraw ? "Confirm withdrawal" : "Confirm — send from Stellar"}</button>
            <button className="btn ghost block" onClick={resetQuote}>Back</button>
          </>
        ) : (
          <>
            <button className="btn block" disabled={busy || !amount.trim() || (kind !== "link" && !address.trim())} onClick={getQuote}>
              {busy ? "Asking for a quote…" : withdraw ? "Review withdrawal" : "Get a quote"}
            </button>
            <p className="tiny">Getting a quote sends nothing. You will see the exact fee and decide before anything moves.</p>
          </>
        )}
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ claim privately on Stellar
export function StellarClaimPanel({ link, onBack, onUseSei }: {
  link: BLink;
  onBack: () => void;
  onUseSei: () => void;
}) {
  const w = useWallet();
  const op = useOp();
  const [quote, setQuote] = useState<StellarClaimQuote | null>(null);
  const [result, setResult] = useState<StellarClaimResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!quote || result) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [quote, result]);
  const expired = quote ? Date.parse(quote.expiresAt) <= now : false;
  const secondsLeft = quote ? Math.max(0, Math.floor((Date.parse(quote.expiresAt) - now) / 1000)) : 0;

  const getQuote = async () => {
    if (!w.address) return;
    setBusy(true); setErr(null);
    try {
      setQuote(await getStellarAdapter().quoteClaimToStellar({ ctx: { batinAddress: w.address }, linkAmount: link.amount }));
      setNow(Date.now());
    } catch (e) { setErr(explain(e).message); }
    finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!quote || !w.address || !w.wallet || expired) return;
    setErr(null);
    const defs = [
      { id: "find", label: "Find the payment in the Sei pool" },
      { id: "prove", label: "Prove the claim on this device" },
      { id: "submit", label: "Claim privately on Sei, into the solver's address" },
      { id: "cctp", label: "Move it to Stellar through Circle" },
      { id: "shield", label: "Shield it into your private Stellar balance" },
      { id: "final", label: "Approval, then update your Stellar balance" },
    ];
    const stageMap: Record<string, string> = { sync: "find", prove: "prove", "sei-claim": "submit", submit: "shield", cctp: "cctp", shield: "shield", approval: "final", payout: "shield", final: "final" };
    const r = await op.run(defs, async (rep) => {
      let relayer;
      try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; }
      catch { throw new Error("The testnet sponsor is unavailable, so the claim can't be submitted right now. Nothing was claimed."); }
      return getStellarAdapter().executeClaimToStellar({
        ctx: { batinAddress: w.address! }, quote,
        claimOnSei: (solverBatinAddress) => claimLinkToBatinAddress(
          w.wallet!, relayer, link,
          { batinAddress: solverBatinAddress, expiresAt: quote.expiresAt, quoteId: quote.id },
          (id, state, detail) => rep(id, state, detail),
        ),
        report: (stage, state, detail) => rep(stageMap[stage] ?? stage, state, detail),
      });
    });
    if (r) {
      setResult(r);
      if (r.status === "paid") {
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: r.seiTxHash ?? r.stellarTxHash, note: "claimed privately on Stellar", chain: r.seiTxHash ? "sei" : "stellar" });
        w.refresh(); w.refreshStellar();
      }
    }
  };

  if (result?.status === "paid") return (
    <div className="result">
      <Success />
      <p className="big">{quote ? stellarAmt(quote.payoutAmount, "USDC") : ""} is in your private Stellar balance.</p>
      <p className="muted">Same wallet, Stellar side. Open your wallet to see it under Private Stellar balance — you can send from there to a link, another private balance, or a public address.
        {result.stellarTxHash ? <> <a href={stellarTxUrl(result.stellarTxHash)} target="_blank" rel="noreferrer">View the Stellar transaction</a></> : null}</p>
      <Link href="/app" className="btn block">Open your wallet</Link>
    </div>
  );
  if (result?.status === "already-claimed") return (
    <div className="result">
      <p className="big">Already claimed.</p>
      <p className="muted">Someone opened this link first, or the sender took it back. The solver was not paid anything, and no payout is coming.</p>
      <Link href="/app" className="btn ghost block">Go to the wallet</Link>
    </div>
  );
  if (result?.status === "not-found") return (
    <div className="result">
      <p className="big">Not in the pool yet.</p>
      <p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Nothing was claimed — and nothing was claimed into Sei either. Wait a moment, then try again; you may need a fresh quote.</p>
      <button className="btn block" onClick={() => { setResult(null); setQuote(null); }}>Try again</button>
      <button className="btn ghost block" onClick={onUseSei}>Claim into my Sei balance instead</button>
    </div>
  );
  if (result && (result.status === "failed" || result.status === "expired")) return (
    <div className="result">
      <p className="big">{result.status === "failed" ? "The move to Stellar failed." : "This quote expired."}</p>
      <p className="muted">If your Sei claim already landed, the money is with the solver, not lost in the link — keep this quote reference and contact Batin: {result.quoteId}. It has <strong>not</strong> been claimed into your Sei balance.</p>
      <Link href="/app" className="btn ghost block">Go to the wallet</Link>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="field">
        <p className="label">Claim privately on Stellar</p>
        <p className="help">
          This lands in your private Batin balance on {STELLAR_NETWORK.name} — the same wallet you are
          using now. No Stellar address, no XLM, nothing to enter. Nothing has been claimed yet, and
          nothing will be claimed into Sei unless you tap that choice yourself. You will see the exact
          fee before you confirm.
        </p>
      </div>
      {err ? (
        <div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{err}</p></div>
      ) : null}
      {op.view}
      {!quote ? (
        <>
          <button className="btn block" disabled={busy || !w.address} onClick={getQuote}>
            {busy ? "Pricing the move to Stellar…" : "Get a quote"}
          </button>
          <button className="btn ghost block" onClick={onBack}>Back</button>
          <button className="btn ghost block" onClick={onUseSei}>Claim into my Sei balance instead</button>
          <p className="tiny">Getting a quote claims nothing. You will see the fee and decide before anything moves.</p>
        </>
      ) : (
        <>
          <dl className="kv">
            <dt>You claim on Sei</dt><dd>{usdc6(quote.linkAmount)}</dd>
            <dt>Fee (move to Stellar)</dt><dd>{stellarAmt(quote.fee, "USDC")}</dd>
            <dt>Into your private Stellar balance</dt><dd>{stellarAmt(quote.payoutAmount, "USDC")}</dd>
            <dt>Quote holds for</dt><dd>{expired ? "expired" : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`}</dd>
          </dl>
          <StellarClaimTrustCopy quote={quote} />
          {expired ? (
            <>
              <p className="help">This quote has expired, so it can&apos;t be claimed against. Nothing has moved.</p>
              <button className="btn block" disabled={busy} onClick={getQuote}>{busy ? "Asking again…" : "Get a fresh quote"}</button>
              <button className="btn ghost block" onClick={onBack}>Back</button>
            </>
          ) : (
            <>
              <button className="btn block" disabled={op.running} onClick={confirm}>Confirm — claim privately on Stellar</button>
              <button className="btn ghost block" disabled={op.running} onClick={onBack}>Back</button>
            </>
          )}
          {op.error && !op.running ? (
            <p className="help">Nothing was claimed into Sei, and the solver was not paid unless the steps above say the Sei claim landed. You can try again — you may need a fresh quote — or claim into your Sei balance instead, only if you choose to.</p>
          ) : null}
        </>
      )}
    </div>
  );
}


// ------------------------------------------------------------------ Add (shield into Stellar)
export function StellarAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [asset, setAsset] = useState<StellarAsset>("USDC");
  const [amount, setAmount] = useState("");
  const [acct, setAcct] = useState<StellarDepositAccount | null>(null);
  const [prep, setPrep] = useState<"preparing" | "ready" | "failed">("preparing");
  const prepare = () => {
    if (!w.address) return;
    setPrep("preparing"); setErr(null);
    getStellarAdapter().prepareDepositAccount({ batinAddress: w.address })
      .then((a) => { setAcct(a); setPrep(a.exists && a.usdcTrustline ? "ready" : "failed"); })
      .catch((e) => { setPrep("failed"); setErr(explain(e).message); });
  };
  const [done, setDone] = useState<{ hash: string; pending: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Auto-setup on open: create account + USDC trustline before the address
  // is presented as fundable (a faucet payment to a new account fails).
  useEffect(prepare, [w.address]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = async () => {
    if (!w.address) return;
    setErr(null);
    let v: bigint;
    try { v = parseStellarAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    const defs = [
      { id: "sync", label: "Check your Stellar deposit account" },
      { id: "prove", label: "Prove the deposit on this device" },
      { id: "submit", label: "Shield into the Stellar pool" },
      { id: "approval", label: "Approval (testnet service)" },
      { id: "final", label: "Update your Stellar balance" },
    ];
    const r = await op.run(defs, (rep) => getStellarAdapter().shieldFromDeposit({
      ctx: { batinAddress: w.address! }, asset, amount: v,
      report: (stage, state, detail) => rep(stage, state, detail),
    }));
    if (r) {
      setDone(r);
      await w.log({ kind: "deposit", asset: STELLAR_ASSET_ID[asset], amount: asset === "USDC" && stellar7ToUsdc6(v) !== null ? stellar7ToUsdc6(v)!.toString() : undefined, hash: r.hash, note: "private Stellar balance", chain: "stellar" });
      w.refreshStellar();
      getStellarAdapter().depositAccount({ batinAddress: w.address }).then(setAcct).catch(() => {});
    }
  };
  if (op.steps) return (
    <>
      <Top title="Add money" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{done ? (done.pending ? "Deposit pending" : "In your private Stellar balance") : op.error ? "Deposit stopped" : "Shielding on Stellar"}</h2>
        {op.view}
        {done ? (
          <div className="result">
            <Success />
            <p className="big">{amount} {asset} {done.pending ? "is pending approval." : "is now private on Stellar."}</p>
            <p className="muted">The deposit itself is public on Stellar testnet. What you do with it from here is not. <a href={stellarTxUrl(done.hash)} target="_blank" rel="noreferrer">View the Stellar transaction</a></p>
            <button className="btn block" onClick={back}>Done</button>
          </div>
        ) : op.error && !op.running ? <button className="btn block" onClick={() => op.reset()}>Back to the form</button> : null}
      </div></div>
      {toast}
    </>
  );
  return (
    <>
      <Top title="Add money" onBack={back} />
      <div className="app-col"><div className="screen">
        {header}
        <div className="flow-head"><h2>Add money on Stellar</h2><p className="intro">Send USDC to your own Stellar deposit address and it shields itself. The arrival is public; everything after shielding is private.</p></div>
        <div className="field"><span className="step-label"><span className="step-n" aria-hidden="true">1</span>Send to your Stellar deposit address</span></div>
        <DepositCard chain="stellar" say={say} />
        <p className="intro">Shield public Stellar testnet USDC or XLM into your private Stellar balance. Your deposit account below is derived from your Batin seed — same account on every device, no separate Stellar wallet to back up. The deposit is public; everything after is private. Testnet only, unaudited.</p>
        <div className="field">
          <span className="lab">Your Stellar deposit address</span>
          {prep === "preparing" ? <p className="help" role="status">Setting up your Stellar deposit account — creating it and adding the USDC trustline, so payments can actually land…</p> : null}
          {prep === "failed" ? <><p className="help" role="alert">Setup didn't finish, so don't send funds to this address yet — a payment could fail. Nothing has moved.</p><div className="chips"><button className="chip" type="button" onClick={prepare}>Retry setup</button></div></> : null}
          {acct && prep === "ready" ? (
            <>
              <p className="mono" style={{ wordBreak: "break-all" }}>{acct.address}</p>
              <div className="chips">
                <button className="chip" type="button" onClick={async () => { try { await navigator.clipboard.writeText(acct.address); say("Address copied"); } catch { say("Copy isn't allowed here. Select the address instead."); } }}>Copy</button>
              </div>
              <p className="help">
                <>Ready to receive. On it: {fmtStellar(acct.xlm)} XLM · {fmtStellar(acct.usdc)} USDC. Send testnet USDC here from Circle&apos;s faucet (Stellar testnet), then shield it below.</>
              </p>
            </>
          ) : null}
        </div>
        <div className="seg" role="group" aria-label="Asset">
          {(["USDC", "XLM"] as StellarAsset[]).map((a) => (
            <button key={a} type="button" aria-pressed={asset === a} onClick={() => { setAsset(a); setAmount(""); }}>{a}</button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="stellar-add-amt">Amount</label>
          <input id="stellar-add-amt" className="input amount" inputMode="decimal" autoComplete="off" placeholder="0" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          <p className="help">Only {asset} already on your deposit address above can be shielded. USDC on Sei or Base can&apos;t be shielded here — claim a Sei link privately on Stellar instead.</p>
        </div>
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" disabled={!amount.trim() || prep !== "ready"} onClick={start}>Shield {amount || ""} {asset} on Stellar</button>
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ s1 link claim
export function StellarLinkClaimPanel({ linkUrl, amountLabel }: { linkUrl: string; amountLabel: string }) {
  const w = useWallet();
  const op = useOp();
  const [result, setResult] = useState<{ status: string; hash?: string } | null>(null);
  const start = async () => {
    if (!w.address) return;
    const defs = [
      { id: "sync", label: "Find the payment in the Stellar pool" },
      { id: "final", label: "Claim into your private Stellar balance" },
    ];
    const r = await op.run(defs, (rep) => getStellarAdapter().claimStellarLink({
      ctx: { batinAddress: w.address! }, linkUrl,
      report: (stage, state, detail) => rep(stage === "sync" ? "sync" : "final", state, detail),
    }));
    if (r) {
      setResult(r);
      if (r.status === "claimed") { w.refreshStellar(); }
    }
  };
  if (result?.status === "claimed") return (
    <div className="result">
      <Success />
      <p className="big">It&apos;s yours, privately on Stellar.</p>
      <p className="muted">It landed in your private Stellar balance — not on Sei. {result.hash ? <a href={stellarTxUrl(result.hash)} target="_blank" rel="noreferrer">View the Stellar transaction</a> : null}</p>
      <Link href="/app" className="btn block">Open your wallet</Link>
    </div>
  );
  if (result?.status === "already-claimed") return (
    <div className="result"><p className="big">Already claimed.</p><p className="muted">Someone opened this link first, or the sender took it back. Nothing was added to your balance.</p><Link href="/app" className="btn ghost block">Go to the wallet</Link></div>
  );
  if (result?.status === "not-found") return (
    <div className="result"><p className="big">Not in the Stellar pool yet.</p><p className="muted">The payment behind this link hasn&apos;t landed, or the pool view is behind. Nothing was claimed — and nothing was claimed into Sei either.</p>
      <button className="btn block" onClick={() => { setResult(null); op.reset(); }}>Try again</button></div>
  );
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <p className="intro">This is a Stellar link holding {amountLabel} in Batin&apos;s Stellar testnet pool. Claiming lands in your private Stellar balance, same wallet — it never lands on Sei by itself, and you need no Stellar address or XLM (Batin sponsors the testnet fee). Nothing is claimed until you tap.</p>
      {op.view}
      <button className="btn block" disabled={op.running || !w.address} onClick={start}>Claim into my private Stellar balance</button>
      <p className="tiny">Testnet only, unaudited. The Stellar pool is small, so this hides you among few people for now.</p>
    </div>
  );
}
