"use client";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "./WalletProvider";
import { useViews } from "./op";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow, type NewWalletHow } from "./Start";
import { Home, PayHome, MoreHome, ChainDetail, Receive, Add, Send, Withdraw, ActivityScreen, Settings, type View, type ChainChoice } from "./Screens";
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

export type Intent = { kind: "open" } | { kind: "new"; how: NewWalletHow; done: () => void; fail: (e: unknown) => void } | { kind: "restore" };

export function AppShell({ intent, onExit, initialView = "home" }: { intent: Intent; onExit: () => void; initialView?: View }) {
  const w = useWallet();
  const { view, go, back, reset } = useViews<View>(initialView);
  // Which pool Send/Add/Withdraw open on. Navigation keeps the last chain
  // the user was on; home and chain detail pass a chain explicitly.
  const [chain, setChain] = useState<ChainChoice>("sei");
  const [payTo, setPayTo] = useState("");
  const goView = (v: View) => { go(v); };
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
  else if (w.phase === "none") body = <><Top /><div className="app-col"><StartFlow onWallet={(how) => w.create(how)} onRestore={() => setOb("restore")} /></div></>;
  else if (w.phase === "locked") body = <Unlock onRestoreDifferent={() => setOb("restore")} />;
  else {
    ready = true;
    const toMore = () => goView("more");
    const sub = (label: string, el: React.ReactNode) => (<>
      <nav className="crumbs" aria-label="Breadcrumb"><button type="button" onClick={toMore}>More</button><span aria-hidden="true">/</span><span aria-current="page">{label}</span></nav>
      {el}
    </>);
    body = view === "pos" ? sub("Point of sale", <Pos back={toMore} />)
      : view === "checkout" ? sub("Checkout", <Checkout back={toMore} />)
      : view === "phone" ? sub("Your phone number", <PhoneClaim back={toMore} />)
      : view === "handle" ? sub("Your $handle", <HandlePay back={toMore} />)
      : view === "merchant" ? sub("Merchant dashboard", <MerchantDashboard back={toMore} />)
      : view === "pay" ? <PayHome go={goView} payTo={(to) => { setPayTo(to); goView("send"); }} />
      : view === "more" ? <MoreHome go={goView} />
      : view === "receive" ? <Receive back={back} go={goView} />
      : view === "add" ? <Add key={chain} back={back} initialChain={chain} goReceive={() => goView("receive")} />
      : view === "send" ? <Send key={chain + payTo} back={back} initialChain={chain} initialTo={payTo} />
      : view === "withdraw" ? <Withdraw key={chain} back={back} initialChain={chain} goChain={goChain} />
      : view === "chain" ? <ChainDetail chain={chain} back={back} go={goView} goChain={goChain} />
      : view === "activity" ? <ActivityScreen back={back} />
      : view === "settings" ? <Settings back={back} />
      : view === "payroll" ? <Payroll back={back} />
      : view === "cash" ? <QrCash back={back} />
      : <Home go={goView} goChain={goChain} />;
  }
  if (ready) return <WalletFrame view={view} go={goView} reset={reset}>{body}</WalletFrame>;
  return <div className="app"><main id="main">{body}</main></div>;
}
