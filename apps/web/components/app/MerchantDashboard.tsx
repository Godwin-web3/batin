"use client";
// Merchant dashboard: today's sales, pending vs paid, POS/checkout/request
// payments in one list, receipts. Staff view shows paid, never total balance:
// balance stays hidden behind conceal/passkey unlock state.
import { useMemo, useState } from "react";
import { useWallet } from "./WalletProvider";
import { Top } from "./chrome";
const fmtUsdc = (base?: string) => base ? (Number(BigInt(base)) / 1e6).toFixed(2) : "—";
export function MerchantDashboard({ back }: { back?: () => void } = {}) {
  const w = useWallet(); const [staff, setStaff] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const rows = useMemo(() => {
    const asks = (w.asks || []).map((a: any) => ({
      at: a.at, label: a.reference || a.purpose || a.name || "Payment request",
      amount: a.amount, status: a.paidCommitment ? "Paid" : "Pending", chain: a.paidChain || "—",
    }));
    const acts = (w.activity || []).filter((a: any) => ["received", "deposit", "claim"].includes(a.kind) && a.asset === 2)
      .map((a: any) => ({ at: a.at, label: a.note?.startsWith("deposit:") ? "Shield / deposit received" : "Payment received", amount: a.amount, status: "Paid", chain: a.chain || "sei", hash: a.hash }));
    return [...asks, ...acts].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 50);
  }, [w.asks, w.activity]);
  const paidToday = rows.filter(r => r.status === "Paid" && String(r.at).startsWith(today));
  const totalToday = paidToday.reduce((s, r) => s + (r.amount ? Number(BigInt(r.amount)) / 1e6 : 0), 0);
  const pending = rows.filter(r => r.status === "Pending").length;
  const receipt = (r: any) => {
    const text = `Batin receipt\n${r.label}\n${fmtUsdc(r.amount)} USDC · ${r.status} · ${r.chain}\n${new Date(r.at).toLocaleString()}${r.hash ? `\nTx: ${r.hash}` : ""}\nTestnet only`;
    navigator.clipboard?.writeText(text).catch(() => {});
  };
  return <div className="app"><Top title="Merchant dashboard" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>Merchant dashboard</h2>
    <p className="intro">Today&apos;s sales, pending and paid, POS, checkout and requests in one list. Staff see paid — never your total balance.</p>
    <label className="check"><input type="checkbox" checked={staff} onChange={e => setStaff(e.target.checked)} /> Staff view (hide totals)</label>
    {!staff && <div className="notice"><p><strong>{totalToday.toFixed(2)} USDC</strong> paid today · {paidToday.length} payments · {pending} pending</p>
      <p className="tiny">Settlement: payments settle into your private balance on their chain. Withdraw to an external wallet or cash out via partner when live. Balance itself is never shown here.</p></div>}
    {staff && <p className="intro">{pending} pending · latest payments below. Totals and balance hidden.</p>}
    <div className="h-sec"><h3>Payments</h3></div>
    {rows.length === 0 && <p className="intro">No payments yet. Charge from POS or share a request/checkout link.</p>}
    {rows.map((r: any, i: number) => <div key={i} className="notice"><p><strong>{r.label}</strong> — {fmtUsdc(r.amount)} USDC · {r.status} · {r.chain}</p>
      <p className="tiny">{new Date(r.at).toLocaleString()}</p>
      <button className="btn ghost" type="button" onClick={() => receipt(r)}>Copy receipt</button></div>)}
    <p className="tiny">Testnet only, unaudited. Receipts copy as plain text for customers.</p>
  </div></main></div></div>;
}
