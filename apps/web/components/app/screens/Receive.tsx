"use client";
import { useEffect, useState } from "react";
import { invoiceLabel, asInvoice, invoiceStatus } from "@/lib/wallet/invoice";
import { useWallet } from "../WalletProvider";
import { Top, AmountField, ShareCopy, Address, useToast, short } from "../ui";
import { IconLink, IconCheck } from "../icons";
import { FundingCard } from "../Funding";
import { DepositCard } from "../Deposit";
import { MerchantRequestCard, RequestList, RequestQr } from "../Merchant";
import { parseAmount, deposit, explain } from "@/lib/wallet/engine";
import { NETWORK, CONTRACTS, txUrl, addr, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, type AssetId } from "@/lib/config";
import { formatRequest, requestFor, formatTag } from "@batin/sdk";
import { findTag, myListedName, myTagName, rememberListed } from "@/lib/wallet/tags";
import { ownName, readName } from "@/lib/names";
import { Amount, when } from "./shared";
import type { View, Go } from "./shared";
import { Add } from "./Add";
import { Send } from "./Send";

// ------------------------------------------------------------------ receive
export function Receive({ back, go }: { back: () => void; go?: Go }) {
  const w = useWallet();
  const [tab, setTab] = useState<"private" | "deposit">("private");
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
      if (!res.ok) throw new Error(data.error || "The name did not land on Sei.");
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
      return setErr("Choose SEI or USDC if you want to ask for an amount.");
    }
    let text = label;
    if (inv) {
      if (asset === 0 || amt === 0n) return setErr("An invoice needs an asset and an amount, so this device can tell when it's paid.");
      try { text = invoiceLabel({ ref, due: due || undefined }); } catch (e) { return setErr(explain(e).message.replace(/^reference:/, "Reference:")); }
    }
    try {
      const req = requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, { tokenId: token, amount: amt, label: text });
      setUrl(formatRequest(req, location.origin));
      void w.saveAsk({ asset, amount: amt.toString(), label: req.label });
    } catch (e) { setErr(explain(e).message); }
  };

  return (
    <>
      <Top title="Receive" onBack={back} />
      <div className="app-col"><div className="screen">
        <div className="seg" role="group" aria-label="Receive type">
          <button type="button" aria-pressed={tab === "private"} onClick={() => setTab("private")}>Private address</button>
          <button type="button" aria-pressed={tab === "deposit"} onClick={() => setTab("deposit")}>Advanced: deposit addresses</button>
        </div>
        {tab === "deposit" ? (
          <>
            <p className="intro"><strong>Your shield address.</strong> Send normal USDC from any exchange or public wallet to your shield address on Sei, Base, Stellar, Elysium, BNB or Celo — it shields itself into your private balance, Batin closed, sender needs no account. Arrival is public, after shielding it is private. Check the network before sending.</p>
            <FundingCard compact say={say} />
            {SOLVER_URL ? <DepositCard chain="base" say={say} compact /> : null}
            {STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact /> : null}
            {ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact /> : null}
            {BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact /> : null}
            {CELO_ENABLED ? <DepositCard chain="celo" say={say} compact /> : null}
          </>
        ) : (<>
        <h2>Anyone can pay you. Only you can see it.</h2>
        <p className="intro">Safe to share. Someone with a Batin wallet can pay it privately: neither the amount nor the asset appears on-chain, and they learn nothing about your balance.</p>
        {w.address ? <div style={{ textAlign: "center" }}><RequestQr url={formatRequest(requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, {}), location.origin)} alt="QR code to pay your Batin address privately" /></div> : null}
        {w.address ? <Address value={w.address} /> : null}
        {w.address ? <ShareCopy value={w.address} label="Share address" shareTitle="My Batin address" toast={say} /> : null}

        <div className="h-sec"><h3>{shown ? "Your name" : "Name"}</h3></div>
        {shown ? (
          <>
            <div className="namecard">
              <div className="nc-top">
                <span className="nc-av" aria-hidden="true">{shown.slice(0, 1).toUpperCase()}</span>
                <div className="nc-body">
                  <p className="your-name" style={{ ["--n" as string]: shown.length + 1 }} title={`@${shown}`}>@{shown}</p>
                  <p className="nc-sub"><IconCheck width={14} height={14} aria-hidden="true" /> <span>Listed on Sei</span>{w.address ? <span className="mono nc-addr">{short(w.address, 4)}</span> : null}</p>
                </div>
              </div>
              <ShareCopy value={`@${shown}`} label="Share name" shareTitle={`Pay @${shown} on Batin`} toast={say} tone="vault" />
            </div>
            <p className="tiny">Anyone can type this and pay you. This address keeps this one name.{listed?.hash ? <> <a href={txUrl(listed.hash)}>View the transaction</a></> : null}</p>
          </>
        ) : (
          <>
            <p className="intro">List a short name on Sei. Anyone can type it and pay this address. The name and this Batin address are public. Your Sei funding account is not. There is no fee. You list one name.</p>
            <div className="field">
              <label htmlFor="tag-name" className="visually-hidden">Name</label>
              <div className="input-at">
                <span aria-hidden="true">@</span>
                <input id="tag-name" className="input" maxLength={16} placeholder="ada" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={tagName} onChange={(e) => setTagName(e.target.value)} />
              </div>
              <p className="help">3 to 16 letters or numbers, starting with a letter.</p>
            </div>
            {tagErr ? <p className="field err" role="alert">{tagErr}</p> : null}
            <button className="btn block" type="button" onClick={listName} disabled={!w.address || !tagName.trim() || tagBusy}>{tagBusy ? "Writing to Sei…" : "List this name"}</button>

            <div className="panel tagpanel">
            <div className="h-sec"><h3><IconLink width={18} height={18} aria-hidden="true" /> Or a tag link</h3></div>
            <p className="intro">A tag link is not written on Sei. The other device remembers the name after it opens the link. Two people can sign the same tag. A name already listed on Sei wins if someone types it.</p>
            {myTag ? <p className="intro">This device's tag is @{myTag.name}.</p> : null}
            {myTag ? <ShareCopy value={formatTag(myTag, location.origin)} label="Share tag" shareTitle={`Pay @${myTag.name} on Batin`} toast={say} /> : null}
            <button className="btn ghost block" type="button" onClick={makeTag} disabled={!w.address || !tagName.trim() || tagBusy}>Make a tag link</button>
            </div>
          </>
        )}

        <div className="h-sec"><h3>Request payment</h3></div>
        <p className="intro">For a shop, a job, a split bill. Make a QR with the amount and what it is for; they scan and pay privately from any chain, it lands in your private balance. No wallet needed for them to start — claiming creates theirs. Anyone without Batin can start at <span className="mono">batin.online/request</span>.</p>
        <MerchantRequestCard />
        <RequestList />
        <p className="tiny">Running a shop? Point of sale, dashboard and checkout live under More, in Business.</p>
        <div className="h-sec"><h3>Ask to be paid (link or invoice)</h3></div>
        <p className="intro">A request link holds no money and no secret. Whoever opens it can pay you, and only you can spend what arrives. Nothing moves until they do.</p>
        <div className="seg" role="group" aria-label="What to ask for">
          <button type="button" aria-pressed={asset === 0} onClick={() => { setAsset(0); setAmount(""); setUrl(null); }}>Any</button>
          <button type="button" aria-pressed={asset === 1} onClick={() => { setAsset(1); setUrl(null); }}>SEI</button>
          <button type="button" aria-pressed={asset === 2} onClick={() => { setAsset(2); setUrl(null); }}>USDC</button>
        </div>
        {asset !== 0 ? (
          <AmountField asset={asset} value={amount} onChange={(v) => { setAmount(v); setUrl(null); }} label="Amount, if you want one" help="Leave this empty and they choose the amount." />
        ) : <p className="help">They choose the asset and the amount.</p>}
        <label className="check"><input type="checkbox" checked={inv} onChange={(e) => { setInv(e.target.checked); setUrl(null); if (e.target.checked && asset === 0) setAsset(2); }} /> This is an invoice (a reference and a due date)</label>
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
          <p className="help">Stays in the link, for the person paying. It is not written on Sei, and it is not proof that you wrote it.</p>
        </div>
        )}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {url ? (
          <>
            <ShareCopy value={url} label={inv ? "Share invoice" : "Share request"} shareTitle={inv ? `Invoice ${ref.trim()}` : "Pay me privately on Batin"} toast={say} copyWarning="Copied. Anyone with the link can pay you. They cannot spend your money." />
            <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
              <li>Every request from this wallet uses the same address. People who see two of them can tell they are both you. The chain still can't.</li>
              <li>If you set an asset and an amount, this device marks the request paid when a new note of that size arrives. Your own deposits and change do not count. Two open requests for the same amount are left unmarked.</li>
            </ul>
          </>
        ) : <button className="btn block" type="button" onClick={make} disabled={!w.address}>{inv ? "Make an invoice link" : "Make a request link"}</button>}

        {w.asks.length ? (
          <>
            <div className="h-sec"><h3>Requests from this device</h3></div>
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
                    <span className={`s${st?.late ? " late" : ""}`}>{st ? `${st.text}. ` : ""}{a.paidCommitment ? "Paid" : amb ? "A matching payment arrived, but another request asks for the same amount." : fixed ? (a.anchored ? "Waiting for a payment" : "Waiting for the next sync") : "The amount wasn't fixed, so a payment can't be tied to this."}</span>
                    {!a.paidCommitment ? <span className="x"><button className="btn ghost" type="button" onClick={() => w.cancelAsk(a.id)}>Cancel</button></span> : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        <div className="notice"><p>Paying someone who doesn't have a wallet yet? Send them a <strong>link</strong> instead (Send, then &ldquo;As a link&rdquo;). That one holds the money.</p></div>
        <p className="tiny">A batin1 address is not a Sei 0x address. Sending SEI or USDC to it from an exchange won't work. To bring funds in, use Add.</p>
        </>)}
      </div></div>
      {toast}
    </>
  );
}
