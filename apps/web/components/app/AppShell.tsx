"use client";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "./WalletProvider";
import { useViews } from "./op";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow, type NewWalletHow } from "./Start";
import { Home, PayHome, MoreHome, ChainDetail, Receive, Add, Send, Withdraw, EmergencyExit, ActivityScreen, Settings, BUSINESS_VIEWS, type View, type ChainChoice, type Mode } from "./Screens";
import { Payroll } from "./Payroll";
import { Pos } from "./Pos";
import { Checkout } from "./Checkout";
import { PhoneClaim } from "./PhoneClaim";
import { HandlePay } from "./HandlePay";
import { MerchantDashboard } from "./MerchantDashboard";
import { QrCash } from "./QrCash";
import { Top } from "./ui";
import { Busy } from "./chrome";
import { WalletFrame } from "./Sidebar";
import { hatOf as hatOfView, landingFor, TOP_OF } from "@/lib/ui/hats";
const hatOf = (v: View): Mode | null => hatOfView(v);

export type Intent = { kind: "open" } | { kind: "new"; how: NewWalletHow; done: () => void; fail: (e: unknown) => void } | { kind: "restore" };

/**
 * A tab left open across a deploy keeps running the old bundle in memory —
 * screens then look like last week's build (this bit withdraw: unified form
 * live, phone still showing per-chain balance cards). Compare the commit
 * baked into this bundle with the one /api/status reports, and offer a
 * refresh instead of silently staying stale. Never auto-reloads: a proof
 * or payment in flight must not be interrupted.
 */
function UpdateBanner() {
  const [stale, setStale] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const mine = process.env.BATIN_COMMIT;
    if (!mine || mine === "unknown") return;
    let live = true;
    const check = async () => {
      try {
        const r = await fetch("/api/status", { cache: "no-store" });
        if (!r.ok) return;
        const j = await r.json();
        const theirs = j?.version?.commit;
        if (live && theirs && theirs !== "unknown" && theirs !== mine) setStale(true);
      } catch { /* offline: keep running what we have */ }
    };
    check();
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(check, 5 * 60_000);
    return () => { live = false; document.removeEventListener("visibilitychange", onVis); clearInterval(t); };
  }, []);
  if (!stale || dismissed) return null;
  return (
    <div className="toast" role="status" style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <span>A new version of Batin is ready.</span>
      <button type="button" className="textbtn" style={{ color: "inherit", fontWeight: 700 }} onClick={() => location.reload()}>Refresh</button>
      <button type="button" className="textbtn" style={{ color: "inherit" }} aria-label="Dismiss update notice" onClick={() => setDismissed(true)}>Later</button>
    </div>
  );
}

export function AppShell({ intent, onExit, initialView = "home" }: { intent: Intent; onExit: () => void; initialView?: View }) {
  const w = useWallet();
  const { view, go, back, reset } = useViews<View>(initialView);
  // Which pool Send/Add/Withdraw open on. Navigation keeps the last chain
  // the user was on; home and chain detail pass a chain explicitly.
  const [chain, setChain] = useState<ChainChoice>("sei");
  const [payTo, setPayTo] = useState("");
  const [sendMode, setSendMode] = useState<"address" | "link" | undefined>(undefined);
  // business mode swaps the tabs; a till or checkout link opens straight into it
  const [mode, setModeState] = useState<Mode>(BUSINESS_VIEWS.includes(initialView) ? "business" : "personal");
  useEffect(() => {
    if (initialView !== "home") return;
    try { if (localStorage.getItem("batin.ui.mode") === "business") setModeState("business"); } catch {}
  }, [initialView]);
  const setMode = (m: Mode) => { setModeState(m); try { localStorage.setItem("batin.ui.mode", m); } catch {} };
  // the hat follows the screen, so the back gesture across a switch lands in the right hat
  useEffect(() => {
    const m = hatOf(view);
    if (m && m !== mode) setMode(m);
    // remember where you were in each hat, so switching back takes you there
    if (TOP_OF[mode].includes(view)) { try { localStorage.setItem(`batin.ui.last.${mode}`, view); } catch {} }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  /** Switch hats in place: no reload, and back to the last screen you had open in that hat. */
  const wear = (m: Mode) => {
    if (m === mode) return;
    let last: string | null = null;
    try { last = localStorage.getItem(`batin.ui.last.${m}`); } catch {}
    const to = landingFor(m, last) as View;
    setMode(m);
    go(to);
  };
  const goView = (v: View) => { if (v === "send") setSendMode(undefined); go(v); };
  const goChain = (v: View, c: ChainChoice) => { setChain(c); go(v); };
  // unlocking always lands on the balance, not on whatever screen was open when it locked
  useEffect(() => { if (w.phase === "locked") reset(); }, [w.phase, reset]);
  const [ob, setOb] = useState<"none" | "restore">(intent.kind === "restore" ? "restore" : "none");
  const ran = useRef(false);
  // once the new wallet has opened, locking or removing it must not bring back "Making your wallet…"
  const opened = useRef(false);
  if (w.phase === "ready") opened.current = true;

  // a wallet started on the light welcome screen: the passkey is already done, seal and open it
  useEffect(() => {
    if (intent.kind !== "new" || ran.current || w.phase === "loading") return;
    ran.current = true;
    w.create(intent.how).then(intent.done, intent.fail);
  }, [intent, w.phase, w]);

  let body: React.ReactNode;
  let ready = false;
  if (ob === "restore" && w.phase !== "ready") body = <RestoreFlow onDone={() => setOb("none")} onBack={() => (w.phase === "none" ? onExit() : setOb("none"))} />;
  else if (w.phase === "loading" || (intent.kind === "new" && !opened.current && w.phase !== "ready")) body = <><Top /><div className="app-col"><Busy text={intent.kind === "new" ? "Making your wallet…" : "Opening your wallet…"} /></div></>;
  else if (w.phase === "none") body = <><Top /><div className="app-col"><StartFlow context={initialView === "pos" ? "pos" : initialView === "checkout" ? "checkout" : undefined} onWallet={(how) => w.create(how)} onRestore={() => setOb("restore")} /></div></>;
  else if (w.phase === "locked") body = <Unlock onRestoreDifferent={() => setOb("restore")} />;
  else {
    ready = true;
    const biz = mode === "business";
    const toSettings = () => goView("settings");
    body = view === "pos" ? <Pos back={biz ? undefined : back} />
      : view === "checkout" ? <Checkout back={biz ? undefined : back} />
      : view === "phone" ? <PhoneClaim back={toSettings} />
      : view === "handle" ? <HandlePay back={toSettings} />
      : view === "merchant" ? <MerchantDashboard back={biz ? undefined : back} />
      : view === "pay" ? <PayHome go={goView} payTo={(to) => { setPayTo(to); setSendMode("address"); go("send"); }} payLink={() => { setPayTo(""); setSendMode("link"); go("send"); }} />
      : view === "split" ? <Payroll lite back={back} />
      : view === "more" ? <MoreHome go={goView} onBusiness={() => wear("business")} />
      : view === "receive" ? <Receive back={back} go={goView} />
      : view === "request" ? <Receive back={back} go={goView} initialTab="request" />
      : view === "add" ? <Add key={chain} back={back} initialChain={chain} goReceive={() => goView("receive")} />
      : view === "send" ? <Send key={chain + payTo + sendMode} back={back} initialChain={chain} initialTo={payTo} initialMode={sendMode} onActivity={() => goView("activity")} />
      : view === "withdraw" ? <Withdraw key={chain} back={back} initialChain={chain} goChain={goChain} go={goView} />
      : view === "exit" ? <EmergencyExit back={back} />
      : view === "chain" ? <ChainDetail chain={chain} back={back} go={goView} goChain={goChain} />
      : view === "activity" ? <ActivityScreen back={back} />
      : view === "settings" ? <Settings back={back} go={goView} />
      : view === "payroll" ? <Payroll back={biz ? undefined : back} />
      : view === "cash" ? <QrCash back={back} />
      : view === "scan" ? <QrCash back={back} initialMode="receive" />
      : <Home go={goView} goChain={goChain} />;
  }
  if (ready) return <WalletFrame view={view} go={goView} reset={reset} mode={mode} onPersonal={() => wear("personal")} onBusiness={() => wear("business")}><div key={view} className="view-in">{body}</div><UpdateBanner /></WalletFrame>;
  return <div className="app"><main id="main">{body}</main><UpdateBanner /></div>;
}
