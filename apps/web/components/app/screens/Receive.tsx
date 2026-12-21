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
import { NETWORK, CONTRACTS, txUrl, addr, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, type AssetId } from "@/lib/config";
import { formatRequest, requestFor, formatTag } from "@batin/sdk";
import { findTag, myListedName, myTagName, rememberListed } from "@/lib/wallet/tags";
import { ownName, readName } from "@/lib/names";
import { Amount, when, CHAIN_NAME, chainAvailable } from "./shared";
import type { ChainChoice } from "./shared";
import type { View, Go } from "./shared";
import { Add } from "./Add";
import { Send } from "./Send";

// ------------------------------------------------------------------ receive
export function Receive({ back, go }: { back: () => void; go?: Go }) {
  const w = useWallet();
  const [tab, setTab] = useState<"private" | "deposit">("deposit");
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
      const body = JSON.stringify(proof, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
      const res = await fetch("/api/names/v1", { method: "POST", headers: { "content-type": "application/json" }, body });
      const data = await res.json().catch(() => ({}));
      if (data.code === "Already" && typeof data.name === "string" && w.address) {
        rememberListed(w.address, data.name);
        setFound(data.name);
        setTagName("");
        return;
      }
      if (!res.ok) throw new Error(data.error || "The name didn't save. Try again.");
      if (w.address) rememberListed(w.address, proof.name);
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
      return setErr("Pick USDC or SEI to ask for an amount.");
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

  const chains = (["base", "sei", "stellar", "celo", "elysium", "bnb"] as ChainChoice[]).filter(chainAvailable);
  const on = chains.includes(pick) ? pick : chains[0];
  const mock = on === "elysium" || on === "bnb";

  return (
    <>
      <Top title="Receive" onBack={back} />
      <div className="app-col"><div className="screen">
        <div className="seg" role="group" aria-label="Who is paying you">
          <button type="button" aria-pressed={tab === "deposit"} onClick={() => setTab("deposit")}>From any wallet</button>
          <button type="button" aria-pressed={tab === "private"} onClick={() => setTab("private")}>From Batin</button>
        </div>
        {tab === "deposit" ? (
          <>
            <h2>Get paid from anywhere.</h2>
            <p className="intro">Share your shield address. Money sent to it from an exchange or any wallet turns private by itself, even with Batin closed.</p>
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
              <p className="help">Each network has its own address. Money sent on another network won&apos;t arrive.{mock ? ` ${CHAIN_NAME[on]} uses MockUSDC, a test token with no value.` : ""}</p>
            </div>
            {on === "sei" ? <FundingCard compact say={say} />
              : on === "base" && SOLVER_URL ? <DepositCard chain="base" say={say} compact />
              : on === "stellar" && STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact />
              : on === "elysium" && ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact />
              : on === "bnb" && BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact />
              : on === "celo" && CELO_ENABLED ? <DepositCard chain="celo" say={say} compact />
              : null}
            <p className="tiny">Paid by someone who uses Batin? Give them your Batin address instead, under <button type="button" className="textbtn" onClick={() => setTab("private")}>From Batin</button>. Nothing about that payment shows on the chain.</p>
          </>
        ) : (<>
        <h2>Anyone can pay you. Only you can see it.</h2>
        <p className="intro">Your Batin address is safe to share. Payments to it come from other Batin wallets.</p>
        <Seen chain="That a private payment happened, and when." you="Who paid, the amount and your balance." />
        {w.address ? <div style={{ textAlign: "center" }}><RequestQr url={formatRequest(requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, {}), location.origin)} alt="QR code to pay your Batin address privately" /></div> : null}
        {w.address ? <Address value={w.address} /> : null}
        {w.address ? <ShareCopy value={w.address} label="Share address" shareTitle="My Batin address" toast={say} /> : null}
        <p className="tiny">Exchanges can&apos;t send to a batin1 address. For those, use <button type="button" className="textbtn" onClick={() => setTab("deposit")}>From any wallet</button>.</p>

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
            <p className="tiny">Anyone can type @{shown} in Pay to pay you. This address keeps this one name.{listed?.hash ? <> <a href={txUrl(listed.hash)}>See the record</a></> : null}</p>
          </>
        ) : (
          <>
            <p className="intro">Pick a short name. People type it in Pay instead of your address. It&apos;s free, and you get one.</p>
            <div className="field">
              <label htmlFor="tag-name" className="visually-hidden">Name</label>
              <div className="input-at">
                <span aria-hidden="true">@</span>
                <input id="tag-name" className="input" maxLength={16} placeholder="ada" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={tagName} onChange={(e) => setTagName(e.target.value)} />
              </div>
              <p className="help">3 to 16 letters or numbers, starting with a letter. The name and your Batin address are public. Your balance is not.</p>
            </div>
            {tagErr ? <p className="field err" role="alert">{tagErr}</p> : null}
            <button className="btn block" type="button" onClick={listName} disabled={!w.address || !tagName.trim() || tagBusy}>{tagBusy ? "Saving your name…" : "Take this name"}</button>
            <details className="more">
              <summary>Share it as a link instead</summary>
              <p className="tiny">A name link isn&apos;t saved publicly. Phones that open it remember the name. A saved name wins if both exist.</p>
              {myTag ? <p className="tiny">This phone&apos;s name link is @{myTag.name}.</p> : null}
              {myTag ? <ShareCopy value={formatTag(myTag, location.origin)} label="Share name link" shareTitle={`Pay @${myTag.name} on Batin`} toast={say} /> : null}
              <button className="btn ghost block" type="button" onClick={makeTag} disabled={!w.address || !tagName.trim() || tagBusy}>Make a name link</button>
            </details>
          </>
        )}

        <div className="h-sec"><h3>Ask for a payment</h3></div>
        <p className="intro">For a shop, a job or a split bill. Set the amount and what it&apos;s for. They scan and pay from any chain, and it lands in your private balance. They don&apos;t need a wallet first.</p>
        <MerchantRequestCard />
        <RequestList />
        <details className="more">
          <summary>Make a request link or invoice</summary>
        <p className="intro">A request link holds no money. Whoever opens it can pay you, and only you can spend what arrives.</p>
        <div className="seg" role="group" aria-label="What to ask for">
          <button type="button" aria-pressed={asset === 0} onClick={() => { setAsset(0); setAmount(""); setUrl(null); }}>Any</button>
          <button type="button" aria-pressed={asset === 2} onClick={() => { setAsset(2); setUrl(null); }}>USDC</button>
          <button type="button" aria-pressed={asset === 1} onClick={() => { setAsset(1); setUrl(null); }}>SEI</button>
        </div>
        {asset !== 0 ? (
          <AmountField asset={asset} value={amount} onChange={(v) => { setAmount(v); setUrl(null); }} label="Amount, if you want one" help="Leave it empty and they choose." />
        ) : <p className="help">They choose what to send and how much.</p>}
        <label className="check"><input type="checkbox" checked={inv} onChange={(e) => { setInv(e.target.checked); setUrl(null); if (e.target.checked && asset === 0) setAsset(2); }} /> Make it an invoice, with a reference and a due date</label>
        {inv ? (
          <div className="inv-fields">
            <div className="field">
              <label htmlFor="inv-ref">Reference</label>
              <input id="inv-ref" className="input" maxLength={24} placeholder="INV-0042" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={ref} onChange={(e) => { setRef(e.target.value); setUrl(null); }} />
            </div>
            <div className="field">
              <label htmlFor="inv-due">Due date</label>
              <input id="inv-due" className="input" type="date" value={due} onChange={(e) => { setDue(e.target.value); setUrl(null); }} />
            </div>
          </div>
        ) : (
        <div className="field">
          <label htmlFor="req-note">Note, optional</label>
          <input id="req-note" className="input" maxLength={48} placeholder="Dinner, invoice 14…" value={label} onChange={(e) => { setLabel(e.target.value); setUrl(null); }} />
          <p className="help">Travels inside the link for the person paying. It isn&apos;t saved anywhere, and it doesn&apos;t prove you wrote it.</p>
        </div>
        )}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {url ? (
          <>
            <ShareCopy value={url} label={inv ? "Share invoice" : "Share request"} shareTitle={inv ? `Invoice ${ref.trim()}` : "Pay me privately on Batin"} toast={say} copyWarning="Copied. Anyone with the link can pay you. They can't spend your money." />
            <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
              <li>Every request from this wallet uses the same address. Someone who sees two can tell both are you. The chain still can&apos;t.</li>
              <li>With a fixed amount, this phone marks the request paid when a payment of that size arrives. Your own deposits and change don&apos;t count. Two open requests for the same amount stay unmarked.</li>
            </ul>
          </>
        ) : <button className="btn block" type="button" onClick={make} disabled={!w.address}>{inv ? "Make an invoice link" : "Make a request link"}</button>}
        </details>

        {w.asks.length ? (
          <>
            <div className="h-sec"><h3>Your open requests</h3></div>
            <ul className="list">
              {w.asks.map((a) => {
                const fixed = (a.asset === 1 || a.asset === 2) && a.amount !== "0";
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

        <div className="notice"><p>Paying someone without a wallet? Send them a <strong>link</strong> from Pay. A link holds the money, like cash.</p></div>
        </>)}
      </div></div>
      {toast}
    </>
  );
}
