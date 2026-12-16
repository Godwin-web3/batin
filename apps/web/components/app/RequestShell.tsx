"use client";
// Paying a request. The fragment is read once and removed from the address bar.
// It is not a secret (it cannot spend anything) but it does name who gets paid,
// so it should not sit in a server log. Nothing is sent until the payer confirms.
import { useEffect, useRef, useState } from "react";
import { asInvoice, invoiceStatus, dueText } from "@/lib/wallet/invoice";
import Link from "next/link";
import type { Hex } from "viem";
import { encodeAddress, parseRequest, parseMerchantRequest, isMerchantRequest, merchantRequestExpired, type PaymentRequest, type MerchantRequest } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow, RequestLead } from "./Start";
import { useOp } from "./op";
import { Top, AssetSeg, AmountField, short, Success, ChainMark } from "./ui";
import { Busy } from "./chrome";
import { explain, fmt, maxSpendable, noteCount, splitBlocks, hiddenBalance, parseAmount, payAddress, combine, sendBase, sendElysium, sendBnb } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, SOLVER_URL, ELYSIUM_ENABLED, BNB_ENABLED, type AssetId } from "@/lib/config";
import type { Intent } from "./AppShell";
import { IconWarn } from "./icons";

const STASH = "batin.v1.pay-request";

function asInput(v: bigint, asset: AssetId): string {
  return fmt(v, asset, ASSETS[asset].decimals).replace(/,/g, "");
}

export function RequestShell({ boot, onExit }: { boot: Intent; onExit: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [req, setReq] = useState<PaymentRequest | null>(null);
  const [merchant, setMerchant] = useState<MerchantRequest | null>(null);
  const [chain, setChain] = useState<"sei" | "base" | "elysium" | "bnb">("sei");
  const [bad, setBad] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [ob, setOb] = useState<"welcome" | "restore">(boot.kind === "restore" ? "restore" : "welcome");
  const [asset, setAsset] = useState<AssetId>(2);
  const [amount, setAmount] = useState("");
  const [unlockAmount, setUnlockAmount] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ hash: string; amount: string; asset: AssetId } | null>(null);
  const read = useRef(false);
  const ran = useRef(false);

  useEffect(() => {
    if (boot.kind !== "new" || ran.current || w.phase === "loading") return;
    ran.current = true;
    w.create(boot.how).then(boot.done, boot.fail);
  }, [boot, w.phase, w]);

  const take = (raw: string) => {
    try {
      if (isMerchantRequest(raw)) {
        const m = parseMerchantRequest(raw);
        setMerchant(m);
        setReq({ chainId: BigInt(NETWORK.chainId), pool: CONTRACTS.pool, tokenId: 2n, amount: m.amount, address: m.address, label: m.purpose });
        setAsset(2);
        if (m.amount > 0n) setAmount(asInput(m.amount, 2));
        if (merchantRequestExpired(m)) setBad("This payment request has expired. Ask them for a new QR — nothing was paid.");
        return;
      }
      const r = parseRequest(raw);
      if (r.chainId !== BigInt(NETWORK.chainId) || r.pool.toLowerCase() !== CONTRACTS.pool.toLowerCase()) {
        setBad("This request is for a different network or pool than this app.");
      } else if (r.tokenId !== 0n && r.tokenId !== 1n && r.tokenId !== 2n) {
        setBad("This request names an asset Batin doesn't know.");
      }
      setReq(r);
      const a: AssetId = r.tokenId === 1n ? 1 : 2;
      if (r.tokenId === 1n || r.tokenId === 2n) setAsset(a);
      if (r.amount > 0n && (r.tokenId === 1n || r.tokenId === 2n)) setAmount(asInput(r.amount, a));
    } catch {
      setBad("This isn't a complete Batin payment request. Ask them to share it again.");
    }
  };

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const h = location.hash;
    if (h && h.length > 1) {
      history.replaceState(history.state, "", location.pathname);
      try { sessionStorage.setItem(STASH, h); } catch { /* private mode */ }
      take(h);
    } else {
      let saved = "";
      try { saved = sessionStorage.getItem(STASH) ?? ""; } catch { /* ignore */ }
      if (saved) take(saved);
      else setGone(true);
    }
  }, []);

  const fixedAsset = req?.tokenId === 1n || req?.tokenId === 2n;
  const fixedAmount = !!req && req.amount > 0n && !unlockAmount;
  const payee = req ? encodeAddress(req.address) : "";
  const self = !!(w.address && payee && w.address === payee);
  const chainState = chain === "base" ? w.baseState : chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : w.state;
  const max = maxSpendable((merchant ? chainState : w.state) ?? undefined, asset);
  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, asset) : null; } catch { typed = null; }
  const notes = noteCount(w.state ?? undefined, asset);
  const blocked = typed !== null && splitBlocks((merchant ? chainState : w.state) ?? undefined, asset, typed);

  const doCombine = async () => {
    if (!w.wallet) return;
    setErr(null);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Combine two notes on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Update your balance" }],
      (rep) => combine(w.wallet!, relayer, asset, rep),
    );
    if (r) { await w.log({ kind: "combine", asset, hash: r.hash }); w.refresh(); op.reset(); }
  };

  const start = async () => {
    if (!req || !w.wallet) return;
    if (merchant && merchantRequestExpired(merchant)) return setErr("This payment request has expired. Ask them for a new QR — nothing was paid.");
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    if (fixedAsset && BigInt(asset) !== req.tokenId) return setErr(`They asked for ${ASSETS[Number(req.tokenId) as AssetId].symbol}.`);
    if (v > max) {
      if (splitBlocks(w.state ?? undefined, asset, v)) return setErr(`This amount is split across ${noteCount(w.state ?? undefined, asset)} notes. One payment can spend two.`);
      return setErr(max === 0n
        ? `You have no ${ASSETS[asset].symbol} in your private balance yet. Add some, then come back to this page.`
        : `You can pay up to ${fmt(max, asset)} ${ASSETS[asset].symbol} in one payment.`);
    }
    let relayer: Hex | null = null;
    if (!merchant || chain === "sei") {
      try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    }
    const r = await op.run(
      [
        { id: "sync", label: "Read the pool" },
        { id: "prove", label: "Prove the payment on this device" },
        { id: "submit", label: "Submit through the testnet sponsor" },
        { id: "final", label: "Update your balance" },
      ],
      (rep) => merchant && chain === "base" && w.baseWallet ? sendBase(w.baseWallet, v, payee, rep)
        : merchant && chain === "elysium" && w.elysiumWallet ? sendElysium(w.elysiumWallet, v, payee, rep)
        : merchant && chain === "bnb" && w.bnbWallet ? sendBnb(w.bnbWallet, v, payee, rep)
        : payAddress(w.wallet!, relayer!, asset, v, payee, rep),
    );
    if (r) {
      await w.log({ kind: "payment", asset, amount: v.toString(), hash: r.hash, to: short(payee, 8), chain: merchant ? chain : "sei", note: merchant ? `request${merchant.reference ? ` ${merchant.reference}` : ""}${merchant.name ? ` · ${merchant.name}` : ""}` : req.label ? `request: ${req.label}` : "payment request" });
      w.refresh(); if (chain === "base") w.refreshBase(); if (chain === "elysium") w.refreshElysium(); if (chain === "bnb") w.refreshBnb();
      try { sessionStorage.removeItem(STASH); } catch { /* ignore */ }
      setDone({ hash: r.hash, amount: `${fmt(v, asset)} ${ASSETS[asset].symbol}`, asset });
    }
  };

  const problem = gone || bad ? (
    <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main"><div className="screen">
      <h2>{gone ? "Open the request again" : "Can't use this request"}</h2>
      {gone
        ? <p className="intro">The app takes the request out of the address bar as soon as it opens, so reloading this page loses it. Open the original link from your message.</p>
        : <div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{bad}</p></div>}
      <Link href="/app" className="btn ghost block">Go to the wallet</Link>
    </div></main></div></div>
  ) : null;
  if (problem) return problem;

  if (ob === "restore" && w.phase !== "ready") {
    return <div className="app"><RestoreFlow onDone={() => setOb("welcome")} onBack={() => (w.phase === "none" ? onExit() : setOb("welcome"))} /></div>;
  }
  if (w.phase === "loading" || (boot.kind === "new" && w.phase !== "ready")) {
    return <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main"><Busy text={boot.kind === "new" ? "Making your wallet…" : "Opening your wallet…"} /></main></div></div>;
  }
  if (w.phase === "locked") return <div className="app"><Unlock onRestoreDifferent={() => setOb("restore")} /></div>;
  if (w.phase === "none") {
    if (!req) return <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main"><div className="screen"><p className="tiny">Reading the request…</p></div></main></div></div>;
    return (
      <div className="app"><main id="main"><Top title="Payment request" /><div className="app-col">
        <StartFlow context="request" lead={<RequestLead tokenId={req.tokenId} amount={req.amount} label={req.label} />} onWallet={(how) => w.create(how)} onRestore={() => setOb("restore")} />
      </div></main></div>
    );
  }

  let body: React.ReactNode;
  if (!req) body = <div className="screen"><p className="tiny">Reading the request…</p></div>;
  else if (op.steps) body = (
    <div className="screen">
      <h2>{done ? "Paid privately" : op.error ? "Payment stopped" : "Paying"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{done.amount} is on its way into their private balance.</p>
          <p className="muted">On-chain this is two tags and two hashes. No amount, no asset, no recipient. They see it the next time their app syncs — that is their receipt. <a href={merchant && chain === "base" ? baseTxUrl(done.hash) : merchant && chain === "elysium" ? elysiumTxUrl(done.hash) : merchant && chain === "bnb" ? bnbTxUrl(done.hash) : txUrl(done.hash)}>View the transaction</a>.</p>
          <Link href="/app" className="btn block">Open your wallet</Link>
        </div>
      ) : op.error && !op.running ? (
        <>
          {/two notes/i.test(op.error.message) && blocked ? <button className="btn block" onClick={doCombine}>Combine notes</button> : null}
          <button className="btn ghost block" onClick={() => op.reset()}>Back</button>
        </>
      ) : null}
    </div>
  );
  else body = (
    <div className="screen">
      {merchant ? <MerchantSummary m={merchant} /> : <RequestSummary req={req} />}
      {merchant ? (
        <>
          <p className="label">Pay from your private balance on</p>
          <div className="seg" role="group" aria-label="Pay from chain">
            {(["sei", ...(SOLVER_URL ? ["base"] : []), ...(ELYSIUM_ENABLED ? ["elysium"] : []), ...(BNB_ENABLED ? ["bnb"] : [])] as ("sei"|"base"|"elysium"|"bnb")[]).map((c) => (
              <button key={c} type="button" aria-pressed={chain === c} onClick={() => setChain(c)}>
                <ChainMark chain={c} size={18} /> {c === "sei" ? "Sei" : c === "base" ? "Base" : c === "elysium" ? "Elysium" : "BNB"}
              </button>
            ))}
          </div>
          <p className="tiny">It lands in their private {chain === "sei" ? "Sei" : chain === "base" ? "Base" : chain === "elysium" ? "Elysium (test MockUSDC)" : "BNB (test MockUSDC)"} balance. Same wallet, every chain. Stellar requests: pay from Send within Stellar.</p>
        </>
      ) : null}
      {self ? <div className="notice"><p>This request pays your own address. The money stays yours, in a new note.</p></div> : null}
      {fixedAsset ? <p className="label">They asked for {ASSETS[asset].symbol}</p> : <AssetSeg value={asset} onChange={(a) => { setAsset(a); setAmount(""); }} />}
      <AmountField
        asset={asset}
        value={amount}
        onChange={setAmount}
        locked={fixedAmount}
        max={fixedAmount ? undefined : (notes > 2 ? hiddenBalance(w.state ?? undefined, asset) : max)}
        help={fixedAmount
          ? <>They asked for {fmt(req.amount, asset)} {ASSETS[asset].symbol}. You have {fmt(w.state?.balances[String(asset)] ?? 0n, asset)} hidden.</>
          : <>You have {fmt(w.state?.balances[String(asset)] ?? 0n, asset)} {ASSETS[asset].symbol} hidden. Gas is paid by the testnet sponsor.</>}
      />
      {fixedAmount ? <button className="chip" type="button" style={{ justifySelf: "start" }} onClick={() => setUnlockAmount(true)}>Pay a different amount</button> : null}
      {max === 0n && w.state ? (
        <div className="notice">
          <p>Your hidden {ASSETS[asset].symbol} balance is empty. Add funds in the wallet, then open this request again. It stays in this tab.</p>
          <div className="row"><Link href="/app" className="btn ghost">Add funds</Link></div>
        </div>
      ) : null}
      {blocked ? <p className="field err" role="alert">This amount is split across {notes} notes. One payment can spend two. Combine the largest two, then pay.</p> : err ? <p className="field err" role="alert">{err}</p> : null}
      {blocked
        ? <button className="btn block" onClick={doCombine}>Combine notes</button>
        : <button className="btn block" onClick={start} disabled={!w.state}>Pay {amount || ""} {ASSETS[asset].symbol} privately</button>}
      <p className="tiny">Testnet funds only. Paying does not reveal you or the amount on-chain. The person who sent the request already knows their own address.</p>
    </div>
  );

  return <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main">{body}</main></div></div>;
}

function RequestSummary({ req }: { req: PaymentRequest }) {
  const named = req.tokenId === 1n || req.tokenId === 2n;
  const a = (named ? Number(req.tokenId) : 2) as AssetId;
  const amountText = named && req.amount > 0n ? `${fmt(req.amount, a)} ${ASSETS[a].symbol}` : null;
  const iv = asInvoice(req.label);
  return (
    <>
      <p className="label">{iv ? "Invoice" : "Payment request"}</p>
      <h2>{amountText ?? "Pay them privately"}</h2>
      {iv ? (
        <dl className="kv">
          <dt>Reference</dt><dd className="mono">{iv.ref}</dd>
          {iv.due ? <><dt>Due</dt><dd>{dueText(iv.due)}{invoiceStatus(iv).late ? <span className="late"> · {invoiceStatus(iv).text.toLowerCase()}</span> : null}</dd></> : null}
        </dl>
      ) : req.label ? <p className="intro" style={{ marginTop: 0 }}>{req.label}</p> : null}
      {req.label ? <p className="tiny">That note is theirs, written into the link. Sei never sees it, and the app doesn't check that they really wrote it.</p> : null}
      <p className="tiny">Paying <span className="mono">{short(encodeAddress(req.address), 8)}</span>. A request holds no money. Only they can spend what you send.</p>
    </>
  );
}

function MerchantSummary({ m }: { m: MerchantRequest }) {
  return (
    <>
      <p className="label">{m.name ? `Pay ${m.name}` : "Payment request"}</p>
      <h2>{m.amount > 0n ? `${fmt(m.amount, 2)} USDC` : "Pay them privately"}</h2>
      {m.purpose ? <p className="intro" style={{ marginTop: 0 }}>{m.purpose}</p> : null}
      <dl className="kv">
        {m.reference ? <><dt>Reference</dt><dd className="mono">{m.reference}</dd></> : null}
        {m.expiry > 0 ? <><dt>Expires</dt><dd>{new Date(m.expiry * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</dd></> : null}
      </dl>
      <p className="tiny">That name and note are written into the QR by whoever made it; Batin does not verify them. A request holds no money and no secret — only they can spend what you send, into their private balance.</p>
    </>
  );
}
