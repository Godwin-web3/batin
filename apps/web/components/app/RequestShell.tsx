"use client";
// Paying a request. The fragment is read once and removed from the address bar.
// It is not a secret (it cannot spend anything) but it does name who gets paid,
// so it should not sit in a server log. Nothing is sent until the payer confirms.
import { useEffect, useRef, useState } from "react";
import { asInvoice, invoiceStatus, dueText } from "@/lib/wallet/invoice";
import Link from "next/link";
import { keccak256, toBytes, encodeFunctionData, type Hex } from "viem";
import { encodeAddress, decodeAddress, deriveKeys, generateSeed, planShieldTo, buildTx, proveTx, callArgs, poolAbiFor, parseRequest, parseMerchantRequest, isMerchantRequest, merchantRequestExpired, type PaymentRequest, type MerchantRequest } from "@batin/sdk";
import { workerProver } from "@/lib/wallet/prover";
import { addressFingerprint } from "@/lib/wallet/redirection";
import { useWallet } from "./WalletProvider";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow, RequestLead } from "./Start";
import { useOp } from "./op";
import { Top, AssetSeg, AmountField, short, Success, ChainMark, ShareCopy, useToast, Info } from "./ui";
import { RequestQr } from "./Merchant";
import { derivedEscrowAddress } from "./Deposit";
import { Busy } from "./chrome";
import { explain, fmt, maxSpendable, noteCount, splitBlocks, hiddenBalance, parseAmount, payAddress, combine, sendBase, sendElysium, sendBnb, sendCelo, sendRobinhood } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, SOLVER_URL, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, STELLAR_ENABLED, BASE_NETWORK, BASE_CONTRACTS, ELYSIUM_NETWORK, ELYSIUM_CONTRACTS, BNB_NETWORK, BNB_CONTRACTS, CELO_NETWORK, CELO_CONTRACTS, chainAssets, chainAsset, isAssetId, type AssetId } from "@/lib/config";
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
  const [chain, setChain] = useState<"sei" | "base" | "elysium" | "bnb" | "celo" | "robinhood">("sei");
  const [mode, setMode] = useState<"private" | "external">("private");
  const [wantPrivate, setWantPrivate] = useState(false);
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
  // No wallet on this device: any-wallet is the zero-friction default.
  // Deposit addresses are USDC-only rails: a non-USDC (v4) request can only
  // be paid privately, never via the external USDC deposit flow.
  const merchantUsdc = !merchant || merchant.assetId === 2n;
  useEffect(() => {
    if (merchant && merchantUsdc && (merchant.evmDeposit || merchant.stellarDeposit) && (w.phase === "none" || w.phase === "locked")) setMode("external");
  }, [merchant, merchantUsdc, w.phase]);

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
        const a = Number(m.assetId) as AssetId;
        setReq({ chainId: BigInt(NETWORK.chainId), pool: CONTRACTS.pool, tokenId: m.assetId, amount: m.amount, address: m.address, label: m.purpose });
        setAsset(a);
        if (m.amount > 0n) setAmount(asInput(m.amount, a));
        if (merchantRequestExpired(m)) setBad("This payment request has expired. Ask them for a new QR. Nothing was paid.");
        return;
      }
      const r = parseRequest(raw);
      if (r.chainId !== BigInt(NETWORK.chainId) || r.pool.toLowerCase() !== CONTRACTS.pool.toLowerCase()) {
        setBad("This request is for a different network or pool than this app.");
      } else if (r.tokenId < 0n || r.tokenId > 4n) {
        setBad("This request names an asset Batin doesn't know.");
      } else if (r.tokenId >= 1n && !chainAsset("sei", Number(r.tokenId))) {
        setBad(`They asked for ${ASSETS[Number(r.tokenId) as AssetId].symbol}, which the Sei pool doesn't hold yet. On Sei, Batin holds ${chainAssets("sei").map((a) => a.symbol).join(" and ")}. Nothing was paid, and it will not be paid as another asset instead.`);
      }
      setReq(r);
      // Never coerce an unknown asset to USDC: cNGN mislabelled as dollars
      // is a ~1500x value error. Registry assets set the picker exactly.
      if (r.tokenId >= 1n && r.tokenId <= 4n) {
        const a = Number(r.tokenId) as AssetId;
        setAsset(a);
        if (r.amount > 0n) setAmount(asInput(r.amount, a));
      }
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

  const fixedAsset = !!req && isAssetId(Number(req.tokenId)) && !!chainAsset(merchant ? chain : "sei", Number(req.tokenId));
  const fixedAmount = !!req && req.amount > 0n && !unlockAmount;
  const payee = req ? encodeAddress(req.address) : "";
  const self = !!(w.address && payee && w.address === payee);
  const chainState = chain === "base" ? w.baseState : chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : chain === "celo" ? w.celoState : chain === "robinhood" ? w.robinhoodState : w.state;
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
    if (merchant && merchantRequestExpired(merchant)) return setErr("This payment request has expired. Ask them for a new QR. Nothing was paid.");
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    if (fixedAsset && BigInt(asset) !== req.tokenId) return setErr(`They asked for ${ASSETS[Number(req.tokenId) as AssetId].symbol}.`);
    if (merchant && !merchantUsdc && !(asset === 3 && chain === "robinhood") && chain !== "sei") return setErr(`${ASSETS[asset].symbol} requests are paid from your Sei private balance${asset === 3 ? " or your Robinhood MockUSDG balance" : ""} for now. Nothing was paid.`);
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
      (rep) => merchant && chain === "base" && w.baseWallet ? sendBase(w.baseWallet, v, payee, rep, asset)
        : merchant && chain === "elysium" && w.elysiumWallet ? sendElysium(w.elysiumWallet, v, payee, rep, asset)
        : merchant && chain === "bnb" && w.bnbWallet ? sendBnb(w.bnbWallet, v, payee, rep, asset)
        : merchant && chain === "celo" && w.celoWallet ? sendCelo(w.celoWallet, v, payee, rep, asset)
        : merchant && chain === "robinhood" && w.robinhoodWallet ? sendRobinhood(w.robinhoodWallet, v, payee, rep, asset)
        : payAddress(w.wallet!, relayer!, asset, v, payee, rep),
    );
    if (r) {
      await w.log({ kind: "payment", asset, amount: v.toString(), hash: r.hash, to: short(payee, 8), chain: merchant ? chain : "sei", note: merchant ? `request${merchant.reference ? ` ${merchant.reference}` : ""}${merchant.name ? ` · ${merchant.name}` : ""}` : req.label ? `request: ${req.label}` : "payment request" });
      w.refresh(); if (chain === "base") w.refreshBase(); if (chain === "elysium") w.refreshElysium(); if (chain === "bnb") w.refreshBnb(); if (chain === "celo") w.refreshCelo(); if (chain === "robinhood") w.refreshRobinhood();
      try { sessionStorage.removeItem(STASH); } catch { /* ignore */ }
      setDone({ hash: r.hash, amount: `${fmt(v, asset)} ${ASSETS[asset].symbol}`, asset });
    }
  };

  const problem = gone || bad ? (
    <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main"><div className="screen">
      <h2>{gone ? "Open the request again" : "Can't use this request"}</h2>
      {gone
        ? <p className="intro">The request leaves the address bar once it opens. Open the original link again.</p>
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
  // Pay-from-any-wallet needs no Batin wallet: offer it before onboarding.
  if (merchant && merchantUsdc && (merchant.evmDeposit || merchant.stellarDeposit) && (w.phase === "none" || w.phase === "locked") && !wantPrivate) {
    return (
      <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main"><div className="screen">
        <MerchantSummary m={merchant} />
        <p className="label">How do you want to pay?</p>
        <div className="seg" role="group" aria-label="Pay method">
          <button type="button" aria-pressed={mode === "external"} onClick={() => setMode("external")}>From any wallet</button>
          <button type="button" aria-pressed={mode === "private"} onClick={() => setMode("private")}>Privately from Batin</button>
        </div>
        {mode === "external"
          ? <ExternalPay m={merchant} />
          : <>
              <p className="tiny">Paying privately needs your Batin wallet. {w.phase === "locked" ? "Unlock it to continue." : "Create one with a passkey, add funds, then pay. Or pay from any wallet instead, no Batin needed."}</p>
              <button className="btn block" type="button" onClick={() => setWantPrivate(true)}>{w.phase === "locked" ? "Unlock Batin" : "Create Batin wallet"}</button>
            </>}
      </div></main></div></div>
    );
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
          <p className="muted">They see it next time their app syncs. <a href={merchant && chain === "base" ? baseTxUrl(done.hash) : merchant && chain === "elysium" ? elysiumTxUrl(done.hash) : merchant && chain === "bnb" ? bnbTxUrl(done.hash) : merchant && chain === "celo" ? celoTxUrl(done.hash) : merchant && chain === "robinhood" ? robinhoodTxUrl(done.hash) : txUrl(done.hash)}>View the transaction</a>.</p>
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
  else if (merchant && merchantUsdc && mode === "external" && (merchant.evmDeposit || merchant.stellarDeposit)) body = (
    <div className="screen">
      <MerchantSummary m={merchant} />
      <PayModeSeg mode={mode} setMode={setMode} />
      <ExternalPay m={merchant} />
    </div>
  );
  else body = (
    <div className="screen">
      {merchant ? <MerchantSummary m={merchant} /> : <RequestSummary req={req} />}
      {merchant && merchantUsdc && (merchant.evmDeposit || merchant.stellarDeposit) ? <PayModeSeg mode={mode} setMode={setMode} /> : null}
      {merchant && merchantUsdc && !merchant.evmDeposit && !merchant.stellarDeposit ? (
        <p className="tiny">Older request: Batin payment only. Ask for a new one to pay from any wallet.</p>
      ) : null}
      {merchant && !merchantUsdc ? (
        <p className="tiny">This request asks for {ASSETS[Number(merchant.assetId) as AssetId].symbol}. Pay it from your Sei private balance{Number(merchant.assetId) === 3 ? " or your Robinhood MockUSDG balance" : ""}; the any-wallet deposit addresses only take USDC.</p>
      ) : null}
      {merchant ? (
        <>
          <p className="label">Pay from your private balance on</p>
          <div className="seg" role="group" aria-label="Pay from chain">
            {((merchantUsdc ? ["sei", ...(SOLVER_URL ? ["base"] : []), ...(ELYSIUM_ENABLED ? ["elysium"] : []), ...(BNB_ENABLED ? ["bnb"] : []), ...(CELO_ENABLED ? ["celo"] : [])] : asset === 3 && ROBINHOOD_ENABLED ? ["sei", "robinhood"] : ["sei"]) as ("sei"|"base"|"elysium"|"bnb"|"celo"|"robinhood")[]).map((c) => (
              <button key={c} type="button" aria-pressed={chain === c} onClick={() => setChain(c)}>
                <ChainMark chain={c} size={18} /> {c === "sei" ? "Sei" : c === "base" ? "Base" : c === "elysium" ? "Elysium" : c === "celo" ? "Celo" : c === "robinhood" ? "Robinhood" : "BNB"}
              </button>
            ))}
          </div>
          <p className="tiny">It lands in their private {chain === "sei" ? "Sei" : chain === "base" ? "Base" : chain === "elysium" ? "Elysium (test MockUSDC)" : chain === "celo" ? "Celo" : chain === "robinhood" ? "Robinhood (test MockUSDG)" : "BNB (test MockUSDC)"} balance.</p>
        </>
      ) : null}
      {self ? <div className="notice"><p>This request pays your own address. The money stays yours, in a new note.</p></div> : null}
      {fixedAsset ? <p className="label">They asked for {ASSETS[asset].symbol}{asset === 4 ? " (naira, not dollars)" : ""}</p> : <AssetSeg value={asset} assets={chainAssets(merchant ? chain : "sei")} onChange={(a) => { setAsset(a); setAmount(""); }} />}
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
          <p>Your private {ASSETS[asset].symbol} balance is empty. Add money, then come back to this tab.</p>
          <div className="row"><Link href="/app" className="btn ghost">Add funds</Link></div>
        </div>
      ) : null}
      {blocked ? <p className="field err" role="alert">This amount is spread across {notes} notes. Combine the largest two, then pay.</p> : err ? <p className="field err" role="alert">{err}</p> : null}
      {blocked
        ? <button className="btn block" onClick={doCombine}>Combine notes</button>
        : <button className="btn block" onClick={start} disabled={!w.state}>Pay {amount || ""} {ASSETS[asset].symbol} privately</button>}
    </div>
  );

  return <div className="app"><Top title="Payment request" /><div className="app-col"><main id="main">{body}</main></div></div>;
}

function RequestSummary({ req }: { req: PaymentRequest }) {
  const named = req.tokenId >= 1n && req.tokenId <= 4n;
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
      {req.label ? <p className="tiny">Batin doesn't check this note.</p> : null}
      <p className="tiny">Paying <span className="mono">{short(encodeAddress(req.address), 8)}</span>. A request holds no money. Only they can spend what you send.</p>
    </>
  );
}

function MerchantSummary({ m }: { m: MerchantRequest }) {
  return (
    <>
      <p className="label">{m.name ? `Pay ${m.name}` : "Payment request"}</p>
      <h2>{m.amount > 0n ? `${fmt(m.amount, Number(m.assetId) as AssetId)} ${ASSETS[Number(m.assetId) as AssetId].symbol}` : "Pay them privately"}</h2>
      {m.purpose ? <p className="intro" style={{ marginTop: 0 }}>{m.purpose}</p> : null}
      <dl className="kv">
        {m.reference ? <><dt>Reference</dt><dd className="mono">{m.reference}</dd></> : null}
        {m.expiry > 0 ? <><dt>Expires</dt><dd>{new Date(m.expiry * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</dd></> : null}
      </dl>
      <p className="tiny">Batin doesn't check this name or note. Receiver fingerprint <span className="mono">{addressFingerprint(encodeAddress(m.address))}</span> — if you have paid them before and this changed, stop and ask them another way.</p>
    </>
  );
}

function PayModeSeg({ mode, setMode }: { mode: "private" | "external"; setMode: (m: "private" | "external") => void }) {
  return (
    <>
      <p className="label">How do you want to pay?</p>
      <div className="seg" role="group" aria-label="Pay method">
        <button type="button" aria-pressed={mode === "private"} onClick={() => setMode("private")}>Privately from Batin</button>
        <button type="button" aria-pressed={mode === "external"} onClick={() => setMode("external")}>From any wallet</button>
      </div>
    </>
  );
}

type ExtChain = "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo";
const EXT: Record<ExtChain, { label: string; network: string; token: string; rpc?: string; usdc?: string; chainId?: number; native?: string; explorer?: string; pool?: string; depth?: number; generation?: 1 | 2 | 3 }> = {
  sei: { label: "Sei", network: "Sei Atlantic-2 testnet", token: "USDC", rpc: NETWORK.rpc, usdc: CONTRACTS.usdc, chainId: NETWORK.chainId, native: "SEI", explorer: NETWORK.explorer, pool: CONTRACTS.pool, depth: 20, generation: 1 },
  base: { label: "Base", network: "Base Sepolia testnet", token: "USDC", rpc: BASE_NETWORK.rpc, usdc: BASE_CONTRACTS.usdc, chainId: BASE_NETWORK.chainId, native: "ETH", explorer: BASE_NETWORK.explorer, pool: BASE_CONTRACTS.pool, depth: 27, generation: 3 },
  stellar: { label: "Stellar", network: "Stellar testnet", token: "USDC" },
  elysium: { label: "Elysium", network: "Elysium testnet", token: "MockUSDC (test, no value)", rpc: ELYSIUM_NETWORK.rpc, usdc: ELYSIUM_CONTRACTS.usdc, chainId: ELYSIUM_NETWORK.chainId, native: "HYPE", explorer: ELYSIUM_NETWORK.explorer, pool: ELYSIUM_CONTRACTS.pool, depth: 20, generation: 1 },
  bnb: { label: "BNB", network: "BNB Smart Chain testnet", token: "MockUSDC (test, no value)", rpc: BNB_NETWORK.rpc, usdc: BNB_CONTRACTS.usdc, chainId: BNB_NETWORK.chainId, native: "tBNB", explorer: BNB_NETWORK.explorer, pool: BNB_CONTRACTS.pool, depth: 20, generation: 1 },
  celo: { label: "Celo", network: "Celo Sepolia testnet", token: "USDC", rpc: CELO_NETWORK.rpc, usdc: CELO_CONTRACTS.usdc, chainId: CELO_NETWORK.chainId, native: "CELO", explorer: CELO_NETWORK.explorer, pool: CELO_CONTRACTS.pool, depth: 20, generation: 1 },
};

/** Public USDC balance (6dp) of a deposit address, for arrival detection. */
async function publicUsdc(chain: ExtChain, address: string): Promise<bigint | null> {
  try {
    if (chain === "stellar") {
      const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`, { cache: "no-store" });
      if (!r.ok) return null;
      const body = await r.json();
      for (const b of body.balances ?? []) {
        if (b.asset_code === "USDC" && b.asset_issuer === "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5") {
          const [bi, bf = ""] = String(b.balance).split(".");
          return (BigInt(bi || "0") * 10_000_000n + BigInt((bf + "0000000").slice(0, 7) || "0")) / 10n;
        }
      }
      return 0n;
    }
    const cfg = EXT[chain];
    const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
    const r = await fetch(cfg.rpc!, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: cfg.usdc, data }, "latest"] }),
    });
    const j = await r.json();
    return typeof j.result === "string" ? BigInt(j.result) : null;
  } catch { return null; }
}

/** Pool leaf fee (BatinPool.leafFeeWei) read straight from the pool: a
 *  USDC shield must send exactly this as msg.value or it reverts. */
async function poolLeafFeeWei(cfg: { rpc?: string; pool?: string }): Promise<bigint> {
  const data = keccak256(toBytes("leafFeeWei()")).slice(0, 10);
  const r = await fetch(cfg.rpc!, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: cfg.pool, data }, "latest"] }),
  });
  const j = await r.json().catch(() => ({}));
  if (typeof j.result !== "string") throw new Error("Could not read the pool leaf fee. Nothing was sent.");
  return BigInt(j.result);
}

async function waitReceipt(rpc: string, hash: string): Promise<any> {
  for (let i = 0; i < 60; i++) {
    const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }) });
    const j = await r.json().catch(() => ({}));
    if (j.result) {
      if (j.result.status === "0x0") throw new Error("The transaction reverted on-chain. Nothing was paid.");
      return j.result;
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error("Transaction not confirmed yet. Check your wallet before retrying, do not pay twice.");
}

/** Pay normal USDC from any external wallet/exchange to the receiver's
 *  deposit address. It auto-shields into their private balance when their
 *  Batin app next opens. Public until it shields — said plainly. */
function ExternalPay({ m }: { m: MerchantRequest }) {
  const [toast, say] = useToast();
  const chains: ExtChain[] = [
    ...(m.evmDeposit ? (["sei", "base", ...(ELYSIUM_ENABLED ? ["elysium"] : []), ...(BNB_ENABLED ? ["bnb"] : []), ...(CELO_ENABLED ? ["celo"] : [])] as ExtChain[]) : []),
    ...(m.stellarDeposit && STELLAR_ENABLED ? (["stellar"] as ExtChain[]) : []),
  ];
  const [chain, setChain] = useState<ExtChain>(chains[0] ?? "sei");
  const [amount, setAmount] = useState(m.amount > 0n ? asInput(m.amount, 2) : "");
  const [status, setStatus] = useState<"waiting" | "arrived" | "shielded" | "wrong-amount">("waiting");
  const [connected, setConnected] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [payTx, setPayTx] = useState<string | null>(null);
  const [payErr, setPayErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;
  const baseline = useRef<bigint | null>(null);
  const arrivedAt = useRef<bigint | null>(null);
  // Manual-send address: derive the permissionless escrow from the
  // receiver's ownerPub on THIS device. The link's evmDeposit field is
  // unsigned — anyone re-sharing the request could swap in their own
  // address and collect manual payments under the merchant's name. The
  // escrow is bound to the receiver on-chain; nobody can redirect it.
  // Merchant requests are USDC-denominated (asset 2): the shield address
  // is the receiver's USDC escrow on this chain, never another asset's.
  const escrowAddress = chain === "stellar" ? null
    : derivedEscrowAddress(chain, encodeAddress(m.address), 2);
  // Stellar deposit addresses cannot be derived from the receiver on this
  // device (operator account, unsigned in the link): pin the first one seen
  // for this receiver and warn loudly if a later link swaps it.
  const stellarChanged = (() => {
    if (chain !== "stellar" || !m.stellarDeposit) return false;
    try {
      const raw = localStorage.getItem("batin.v1.stellar-deposits");
      const map = raw ? JSON.parse(raw) : {};
      const prev = map[encodeAddress(m.address)];
      return !!prev && prev !== m.stellarDeposit;
    } catch { return false; }
  })();
  const address = chain === "stellar" ? (m.stellarDeposit ?? "") : (escrowAddress ?? "");
  let want: bigint | null = null;
  try { want = amount.trim() ? parseAmount(amount, 2) : null; } catch { want = null; }
  const expired = merchantRequestExpired(m);

  useEffect(() => { baseline.current = null; arrivedAt.current = null; setStatus("waiting"); }, [chain, address]);
  useEffect(() => {
    if (!address || expired) return;
    let gone = false;
    const check = async () => {
      const bal = await publicUsdc(chain, address);
      if (gone || bal === null) return;
      if (baseline.current === null) { baseline.current = bal; return; }
      const delta = bal - baseline.current;
      if (arrivedAt.current !== null && bal < arrivedAt.current - (want ?? 1n) / 2n) { setStatus("shielded"); return; }
      if (delta > 0n) {
        arrivedAt.current = bal;
        setStatus(want !== null && delta !== want ? "wrong-amount" : "arrived");
      }
    };
    void check();
    const t = setInterval(check, 8000);
    return () => { gone = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain, address, expired]);

  if (expired) return <div className="notice rubric" role="alert"><p>This payment request has expired. Ask them for a new QR. Do not send anything.</p></div>;
  const cfg = EXT[chain];

  const connectAndPay = async () => {
    setPayErr(null);
    const eth = (window as any).ethereum;
    if (!eth) { setPayErr("No browser wallet found here. Open this link inside your wallet app's browser, or copy the address below and send manually."); return; }
    if (want === null || want <= 0n) { setPayErr("Enter the amount first."); return; }
    setPaying(true);
    try {
      const accounts: string[] = await eth.request({ method: "eth_requestAccounts" });
      const from = accounts[0];
      setConnected(from);
      const hexId = "0x" + cfg.chainId!.toString(16);
      try {
        await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
      } catch (e: any) {
        if (e?.code === 4902) {
          await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hexId, chainName: cfg.network, nativeCurrency: { name: cfg.native, symbol: cfg.native, decimals: 18 }, rpcUrls: [cfg.rpc], blockExplorerUrls: [cfg.explorer] }] });
        } else throw e;
      }
      // Direct shield, built and proven ON THIS DEVICE (audit HIGH 6).
      // This used to fetch ready-made calldata from the solver and submit
      // it after checking only metadata: a malicious solver could shield
      // the payer's USDC into an attacker's note, and no calldata check
      // can tell whose note a commitment is. Now the note, ciphertexts,
      // proof and calldata are all made here for the receiver in the
      // request link; the solver is not involved at all. The only chain
      // reads are currentRoot()/leafFeeWei() from the pool itself — a
      // lying RPC can make the shield revert, never redirect it.
      say("Preparing your private payment on this device…");
      const depth = cfg.depth ?? 20;
      const rootData = keccak256(toBytes("currentRoot()")).slice(0, 10);
      const rootRes = await fetch(cfg.rpc!, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: cfg.pool, data: rootData }, "latest"] }),
      });
      const rootJson = await rootRes.json().catch(() => ({}));
      if (typeof rootJson.result !== "string") throw new Error("Could not read the pool. Nothing was sent. Send manually to the address below instead.");
      const ephemeral = deriveKeys(generateSeed());
      const plan = planShieldTo(ephemeral, 2n, want, decodeAddress(encodeAddress(m.address)), undefined,
        { variableOutputs: depth === 27 });
      const built = buildTx(plan, ephemeral, [], BigInt(cfg.chainId!), cfg.pool!, depth, BigInt(rootJson.result));
      const proved = await proveTx(built, workerProver(undefined, depth));
      // Belt and braces before any approval: the proved tx must be exactly
      // this shield — amount in, no fee, no public recipient/relayer.
      if (proved.kind !== "shield" || proved.extAmount !== want || proved.fee !== 0n
        || proved.publicAssetId !== 2n || proved.ext.recipient !== "0x0000000000000000000000000000000000000000"
        || proved.ext.relayer !== "0x0000000000000000000000000000000000000000") {
        throw new Error("The shield built on this device did not match this request. Nothing was sent.");
      }
      const calldata = encodeFunctionData({
        abi: poolAbiFor(proved, cfg.generation ?? 1) as any, functionName: "shield", args: callArgs(proved) as any,
      });
      const commitments = proved.commitments.map((c) => "0x" + c.toString(16).padStart(64, "0"));
      const leafFeeWei = await poolLeafFeeWei(cfg);
      const approveData = "0x095ea7b3" + cfg.pool!.slice(2).toLowerCase().padStart(64, "0") + want.toString(16).padStart(64, "0");
      const ah: string = await eth.request({ method: "eth_sendTransaction", params: [{ from, to: cfg.usdc, data: approveData }] });
      await waitReceipt(cfg.rpc!, ah);
      const hash: string = await eth.request({ method: "eth_sendTransaction", params: [{ from, to: cfg.pool, data: calldata, value: "0x" + leafFeeWei.toString(16) }] });
      setPayTx(hash);
      const rc = await waitReceipt(cfg.rpc!, hash);
      // DepositPending(uint256 indexed id, ...) from the pool.
      let depId: bigint | null = null;
      for (const log of rc?.logs ?? []) {
        if (String(log.address).toLowerCase() === cfg.pool!.toLowerCase() && Array.isArray(log.topics) && log.topics.length >= 3) {
          // topics[1] is indexed id only for DepositPending; verify via data length heuristic is unsafe,
          // so match commitment0 in data instead.
          const data = String(log.data ?? "");
          if (data.toLowerCase().includes(commitments[0].slice(2).toLowerCase())) {
            depId = BigInt(log.topics[1]);
          }
        }
      }
      if (depId !== null) {
        const approveUrl = chain === "sei" ? "/api/asp/v1/approve" : `/api/solver/${chain}-relay/approve`;
        const ar = await fetch(approveUrl, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: depId.toString(), commitments }),
        }).catch(() => null);
        if (ar?.ok) setStatus("shielded");
        else say("Shielded into the pool. Approval is pending, it becomes spendable shortly.");
      } else {
        say("Shielded into the pool. Approval follows automatically.");
      }
    } catch (e: any) {
      setPayErr(e?.code === 4001 ? "You cancelled in your wallet. Nothing was sent." : (e?.message ?? "Wallet payment failed. Copy the address below and send manually."));
    } finally { setPaying(false); }
  };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <p className="label">Send from any wallet or exchange, on</p>
      <div className="seg" role="group" aria-label="External pay chain">
        {chains.map((c) => (
          <button key={c} type="button" aria-pressed={chain === c} onClick={() => setChain(c)}>
            <ChainMark chain={c} size={18} /> {EXT[c].label}
          </button>
        ))}
      </div>
      <AmountField asset={2} value={amount} onChange={setAmount} locked={m.amount > 0n}
        help={m.amount > 0n ? `Send exactly ${fmt(m.amount, 2)} ${cfg.token}. A different amount still shields, but they may not match it to this request.` : "They didn't fix an amount. You choose. Batin shields automatically from 0.5 USDC up."} />
      {want !== null && want < 500_000n ? <p className="field err" role="alert">Below 0.5 USDC it stays public on the address and does not auto-shield. Send 0.5 or more.</p> : null}
      {chain !== "stellar" ? (
        <>
          <button type="button" className="btn primary block" disabled={paying || want === null || want <= 0n} onClick={() => void connectAndPay()}>
            {paying ? "Confirm in your wallet…" : connected ? `Pay ${amount || "…"} ${cfg.token} on ${cfg.label}` : `Connect wallet and pay on ${cfg.label}`}
          </button>
          {connected ? <p className="tiny">Connected: <span className="mono">{short(connected)}</span> . You pay the {cfg.label} gas.</p> : null}
          {!hasInjected ? <p className="tiny">No wallet found. Open this link in your wallet app's browser, or send to the address below.</p> : null}
          {payErr ? <p className="field err" role="alert">{payErr}</p> : null}
          {payTx ? <p className="tiny">Sent: <a href={`${cfg.explorer}/tx/${payTx}`} target="_blank" rel="noreferrer">{short(payTx)}</a> , status below updates when it arrives, then shields when they open Batin.</p> : null}
          <p className="label">Or send manually</p>
        </>
      ) : (
        <>
          <p className="tiny">Send to the address below from your Stellar wallet or exchange. This Stellar address comes from the request link and is not verified against the receiver — only use a link you got from them directly.</p>
          {stellarChanged ? <p className="field err" role="alert">This link&apos;s Stellar address is different from the one a previous link for this receiver used. Do not send until they confirm the new address another way.</p> : null}
          {!stellarChanged && m.stellarDeposit ? <button type="button" className="chip" onClick={() => { try { const raw = localStorage.getItem("batin.v1.stellar-deposits"); const map = raw ? JSON.parse(raw) : {}; map[encodeAddress(m.address)] = m.stellarDeposit; localStorage.setItem("batin.v1.stellar-deposits", JSON.stringify(map)); say("Stellar address pinned for this receiver."); } catch {} }}>Pin this Stellar address for them</button> : null}
        </>
      )}
      <div style={{ textAlign: "center", display: "grid", gap: 8, justifyItems: "center" }}>
        <RequestQr url={address} alt={`QR code of the receiver's ${cfg.label} deposit address`} />
        <p className="addr evm" style={{ wordBreak: "break-all", margin: 0 }}>{address}</p>
      </div>
      <ShareCopy value={address} label={`Copy ${cfg.label} deposit address`} toast={say}
        copyWarning={`Copied. Send ${cfg.token} on ${cfg.network} only. The same address on a different network is a different place, and Batin cannot pull it back.`} />
      <div className="notice">
        <p><strong>Check the network: {cfg.network}.</strong> Send {cfg.token} only{m.reference ? <> , reference <span className="mono">{m.reference}</span> is for their records; most wallets can't attach it, the amount is what matches</> : null}.</p>
        <Info><p>Connect wallet shields straight into their private balance. The amount is public on-chain, like any deposit.</p><p>A manual send stays public on their address until they next open Batin. It is theirs, not lost.</p></Info>
      </div>
      <p className="tiny" aria-live="polite">
        {status === "waiting" ? `Waiting for your ${cfg.token} to arrive on ${cfg.label}… keep this page open, it checks every few seconds.`
          : status === "arrived" ? `Arrived on ${cfg.label}. It shields into their private balance when they next open Batin. That is their receipt.`
          : status === "wrong-amount" ? `Something arrived on ${cfg.label}, but not the exact amount asked. It will still shield into their balance; tell them the amount you sent so they can match it${m.reference ? ` to ${m.reference}` : ""}.`
          : `Shielded. The money has moved into their private ${cfg.label} balance.`}
      </p>
      {toast}
    </div>
  );
}
