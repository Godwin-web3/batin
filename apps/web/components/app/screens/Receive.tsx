"use client";
import { useEffect, useState } from "react";
import { invoiceLabel, asInvoice, invoiceStatus } from "@/lib/wallet/invoice";
import { useWallet } from "../WalletProvider";
import { Top, AmountField, ShareCopy, Address, useToast, short, Seen } from "../ui";
import { IconLink, IconCheck } from "../icons";
import { FundingCard } from "../Funding";
import { DepositCard } from "../Deposit";
import { MerchantRequestCard, RequestList, RequestQr } from "../Merchant";
import { parseAmount, deposit, explain } from "@/lib/wallet/engine";
import { NETWORK, CONTRACTS, NAMES_REGISTRY, baseTxUrl, txUrl, addr, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, type AssetId } from "@/lib/config";
import { formatRequest, requestFor, formatTag } from "@batin/sdk";
import { findTag, myListedName, myTagName, rememberListed } from "@/lib/wallet/tags";
import { ownName, readName } from "@/lib/names";
import { Amount, when, CHAIN_NAME, chainAvailable } from "./shared";
import type { ChainChoice } from "./shared";
import type { View, Go } from "./shared";
import { Add } from "./Add";
import { Send } from "./Send";

// ------------------------------------------------------------------ receive
export function Receive({ back, go, initialTab = "deposit" }: { back: () => void; go?: Go; initialTab?: "deposit" | "private" | "request" }) {
  const w = useWallet();
  const [tab, setTab] = useState<"private" | "deposit" | "request">(initialTab);
  const [pick, setPick] = useState<ChainChoice>("base");
  const [toast, say] = useToast();
  const [asset, setAsset] = useState<AssetId | 0>(0);
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [inv, setInv] = useState(false);
  const [ref, setRef] = useState("");
  const [due, setDue] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tagName, setTagName] = useState("");
  const [tagErr, setTagErr] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [listed, setListed] = useState<{ name: string; hash: string } | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const saved = !stale && w.address ? myListedName(w.address) : null;
  const shown = listed?.name ?? found ?? saved;
  const mineName = myTagName();
  const mine = w.address && mineName ? findTag(mineName) : null;
  const myTag = mine && mine.address === w.address ? mine : null;

  useEffect(() => {
    if (!w.address) return;
    const addr = w.address;
    let gone = false;
    (async () => {
      const local = myListedName(addr);
      if (local) {
        try {
          const on = await readName(w.client, local);
          if (gone) return;
          if (on === addr) return;
          setStale(true);
        } catch { /* keep the name this phone already listed */ }
        return;
      }
      try {
        const name = await ownName(w.client, addr);
        if (gone || !name) return;
        rememberListed(addr, name);
        setFound(name);
      } catch { /* the form stays until a claim lands */ }
    })();
    return () => { gone = true; };
  }, [w.address, w.client]);

  const makeTag = () => {
    setTagErr(null);
    try {
      w.makeTag(tagName);
      setTagName("");
    } catch (e) { setTagErr(explain(e).message); }
  };

  const listName = async () => {
    setTagErr(null);
    setTagBusy(true);
    try {
      const proof = w.signName(tagName);
      const proofJson = JSON.parse(JSON.stringify(proof, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
      const qRes = await fetch("/api/names/v1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "quote", proof: proofJson }) });
      const q = await qRes.json().catch(() => ({}));
      if (!qRes.ok || !q.quote) throw new Error(q.error || "The name didn't save. Try again.");
      if (!q.free) throw new Error(q.note || "That name is premium. Paid names are not priced yet in beta, and no payment was taken.");
      const res = await fetch("/api/names/v1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "claim", quote: q.quote, signature: q.signature, proof: proofJson }) });
      const data = await res.json().catch(() => ({}));
      if (data.code === "Already" && typeof data.name === "string" && w.address) {
        rememberListed(w.address, data.name);
        setFound(data.name);
        setTagName("");
        return;
      }
      if (!res.ok) throw new Error(data.error || "The name didn't save. Try again.");
      if (w.address) rememberListed(w.address, proof.name);
      void w.log({ kind: "claim", chain: "base", hash: typeof data.hash === "string" ? data.hash : undefined, note: `Claimed @${proof.name}` });
      setListed({ name: proof.name, hash: data.hash });
      setTagName("");
    } catch (e) { setTagErr(explain(e).message); }
    finally { setTagBusy(false); }
  };

  const make = () => {
    setErr(null);
    if (!w.address) return;
    let token = 0n;
    let amt = 0n;
    if (asset !== 0) {
      token = BigInt(asset);
      if (amount.trim()) {
        try { amt = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
      }
    } else if (amount.trim()) {
      return setErr("Pick USDC to ask for an amount.");
    }
    let text = label;
    if (inv) {
      if (asset === 0 || amt === 0n) return setErr("An invoice needs an amount, so this phone can tell when it's paid.");
      try { text = invoiceLabel({ ref, due: due || undefined }); } catch (e) { return setErr(explain(e).message.replace(/^reference:/, "Reference:")); }
    }
    try {
      const req = requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, { tokenId: token, amount: amt, label: text });
      setUrl(formatRequest(req, location.origin));
      void w.saveAsk({ asset, amount: amt.toString(), label: req.label });
    } catch (e) { setErr(explain(e).message); }
  };

  const chains = (["base", "sei", "stellar", "celo", "elysium", "bnb", "robinhood"] as ChainChoice[]).filter(chainAvailable);
  const on = chains.includes(pick) ? pick : chains[0];
  const mock = on === "elysium" || on === "bnb" || on === "robinhood";

  return (
    <>
      <Top title={tab === "request" ? "Request" : "Receive"} onBack={back} />
      <div className="app-col"><div className="screen">
        <div className="seg" role="group" aria-label="Who is paying you">
          <button type="button" aria-pressed={tab === "deposit"} onClick={() => setTab("deposit")}>Shield address</button>
          <button type="button" aria-pressed={tab === "private"} onClick={() => setTab("private")}>Batin</button>
          <button type="button" aria-pressed={tab === "request"} onClick={() => setTab("request")}>Request</button>
        </div>
        {tab === "deposit" ? (
          <>
            <h2>{on === "stellar" || on === "robinhood" || on === "base" ? "Your shield address." : "Shield address paused."}</h2>
            <p className="intro">{on === "stellar" || on === "robinhood" || on === "base"
              ? "Share it and get paid from any wallet or exchange. The arrival is public; it settles in your private balance."
              : "Old EVM shield addresses can be drained before a payment becomes private, so Batin no longer shows or shares them. Do not reuse an old one. Use the backup address below, a payment request, or your Batin address until fixed shield addresses are deployed."}</p>
            <Seen chain="Who sent it, the amount and the time it arrived." you="That it joined your balance, and everything you do with it next." />
            <div className="field">
              <span className="lab">Which network will they send on?</span>
              <div className="chainpick" role="group" aria-label="Network">
                {chains.map((c) => (
                  <button key={c} type="button" aria-pressed={on === c} onClick={() => setPick(c)}>
                    <img src={`/chains/${c}.svg`} alt="" width={18} height={18} />{CHAIN_NAME[c]}
                  </button>
                ))}
              </div>
              <p className="help">Only send on {CHAIN_NAME[on]}. Money sent on another network won&apos;t arrive.{on === "robinhood" ? " USDG is test money." : mock ? " USDC is test money." : ""}</p>
            </div>
            {on === "sei" ? <FundingCard compact say={say} minimal />
              : on === "base" && SOLVER_URL ? <DepositCard chain="base" say={say} compact minimal />
              : on === "stellar" && STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact minimal />
              : on === "elysium" && ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact minimal />
              : on === "bnb" && BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact minimal />
              : on === "celo" && CELO_ENABLED ? <DepositCard chain="celo" say={say} compact minimal />
              : on === "robinhood" && ROBINHOOD_ENABLED ? <DepositCard chain="robinhood" say={say} compact minimal />
              : null}
            <p className="tiny">Payer uses Batin? Give them your <button type="button" className="textbtn" onClick={() => setTab("private")}>Batin address</button> instead.</p>
          </>
        ) : tab === "private" ? (<>
        <h2>Paid privately, wallet to wallet.</h2>
        <p className="intro">For payments from other Batin wallets.</p>
        <Seen chain="That a private payment happened, and when." you="Who paid, the amount and your balance." />
        {w.address ? <div style={{ textAlign: "center" }}><RequestQr url={formatRequest(requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, {}), location.origin)} alt="QR code to pay your Batin address privately" /></div> : null}
        {w.address ? <Address value={w.address} /> : null}
        {w.address ? <ShareCopy value={w.address} label="Share address" shareTitle="My Batin address" toast={say} /> : null}
        <p className="tiny">Exchanges can&apos;t send to a batin1 address. For those, use the <button type="button" className="textbtn" onClick={() => setTab("deposit")}>address on the Shield address tab</button> — on EVM chains that is your backup address while shield addresses are paused.</p>

        <div className="h-sec"><h3>Your name</h3></div>
        {shown ? (
          <>
            <div className="namecard">
              <div className="nc-top">
                <span className="nc-av" aria-hidden="true">{shown.slice(0, 1).toUpperCase()}</span>
                <div className="nc-body">
                  <p className="your-name" style={{ ["--n" as string]: shown.length + 1 }} title={`@${shown}`}>@{shown}</p>
                  <p className="nc-sub"><IconCheck width={14} height={14} aria-hidden="true" /> <span>Yours</span>{w.address ? <span className="mono nc-addr">{short(w.address, 4)}</span> : null}</p>
                </div>
              </div>
              <ShareCopy value={`@${shown}`} label="Share name" shareTitle={`Pay @${shown} on Batin`} toast={say} tone="vault" />
            </div>
            <p className="tiny">People pay you by typing @{shown}.{listed?.hash ? <> <a href={baseTxUrl(listed.hash)}>See the Base record</a></> : null}</p>
          </>
        ) : (
          <>
            <p className="intro">Pick a name people can pay instead of your address. Your first basic name is free, claimed on Base by the names desk — no SEI or gas needed, whichever chain your balance is on.</p>
            <div className="field">
              <label htmlFor="tag-name" className="visually-hidden">Name</label>
              <div className="input-at">
                <span aria-hidden="true">@</span>
                <input id="tag-name" className="input" maxLength={16} placeholder="yourname" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={tagName} onChange={(e) => setTagName(e.target.value)} />
              </div>
              <p className="help">3 to 16 letters or numbers, starting with a letter. Basic names (6+ characters) are free first; short/premium names are paid later. The name is public.</p>
            </div>
            {tagErr ? <p className="field err" role="alert">{tagErr}</p> : null}
            <button className="btn block" type="button" onClick={listName} disabled={!w.address || !tagName.trim() || tagBusy}>{tagBusy ? "Saving your name…" : "Take this name"}</button>
          </>
        )}

        </>) : (<>
        <h2>Collect with a link or QR.</h2>

        <MerchantRequestCard linkFirst />
        <RequestList />
        {w.asks.length ? (
          <>
            <div className="h-sec"><h3>Your open requests</h3></div>
            <ul className="list">
              {w.asks.map((a) => {
                const fixed = a.asset >= 1 && a.asset <= 4 && a.amount !== "0";
                const amb = fixed && w.ambiguous.some((x) => x.asset === a.asset && x.amount === a.amount);
                const iv = asInvoice(a.label);
                const st = iv && !a.paidCommitment ? invoiceStatus(iv) : null;
                return (
                  <li key={a.id}>
                    <span className="t">{iv ? `Invoice ${iv.ref}` : a.label || "Request"}</span>
                    <span className="v">{fixed ? <Amount v={BigInt(a.amount)} a={a.asset as AssetId} /> : "Any amount"}</span>
                    <span className={`s${st?.late ? " late" : ""}`}>{st ? `${st.text}. ` : ""}{a.paidCommitment ? "Paid" : amb ? "A matching payment came in, but another request asks for the same amount." : fixed ? (a.anchored ? "Waiting for payment" : "Waiting for the next sync") : "No fixed amount, so a payment can't be matched to it."}</span>
                    {!a.paidCommitment ? <span className="x"><button className="btn ghost" type="button" onClick={() => w.cancelAsk(a.id)}>Cancel</button></span> : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        </>)}
      </div></div>
      {toast}
    </>
  );
}
