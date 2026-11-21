"use client";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "./WalletProvider";
import { useViews } from "./op";
import { RestoreFlow, Unlock } from "./Onboarding";
import { StartFlow, type NewWalletHow } from "./Start";
import { Home, Receive, Add, Send, Withdraw, ActivityScreen, Settings, type View } from "./Screens";
import { Payroll } from "./Payroll";
import { Top } from "./ui";
import { IconHome, IconList, IconTeam, IconGear } from "./icons";

const ROOTS: View[] = ["home", "activity", "payroll", "settings"];

function TabBar({ view, tab }: { view: View; tab: (v: View) => void }) {
  const items: { id: View; label: string; icon: React.ReactNode }[] = [
    { id: "home", label: "Home", icon: <IconHome /> },
    { id: "activity", label: "Activity", icon: <IconList /> },
    { id: "payroll", label: "Team", icon: <IconTeam /> },
    { id: "settings", label: "Settings", icon: <IconGear /> },
  ];
  return (
    <div className="tabbar">
      <nav aria-label="Wallet">
        {items.map((it) => (
          <button key={it.id} type="button" aria-current={view === it.id ? "page" : undefined} onClick={() => tab(it.id)}>
            {it.icon}
            {it.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export type Intent = { kind: "open" } | { kind: "new"; how: NewWalletHow; done: () => void; fail: (e: unknown) => void } | { kind: "restore" };

export function AppShell({ intent, onExit }: { intent: Intent; onExit: () => void }) {
  const w = useWallet();
  const { view, go, back, tab, reset } = useViews<View>("home");
  // unlocking always lands on the balance, not on whatever screen was open when it locked
  useEffect(() => { if (w.phase === "locked") reset(); }, [w.phase, reset]);
  const [ob, setOb] = useState<"none" | "restore">(intent.kind === "restore" ? "restore" : "none");
  const ran = useRef(false);

  // a wallet started on the light welcome screen: the passkey is already done, seal and open it
  useEffect(() => {
    if (intent.kind !== "new" || ran.current || w.phase === "loading") return;
    ran.current = true;
    w.create(intent.how).then(intent.done, intent.fail);
  }, [intent, w.phase, w]);

  let body: React.ReactNode;
  if (ob === "restore" && w.phase !== "ready") body = <RestoreFlow onDone={() => setOb("none")} onBack={() => (w.phase === "none" ? onExit() : setOb("none"))} />;
  else if (w.phase === "loading" || (intent.kind === "new" && w.phase !== "ready")) body = <><Top /><div className="app-col"><div className="screen"><p className="tiny" aria-live="polite">{intent.kind === "new" ? "Making your wallet…" : "Opening…"}</p></div></div></>;
  else if (w.phase === "none") body = <><Top /><div className="app-col"><StartFlow onWallet={(how) => w.create(how)} onRestore={() => setOb("restore")} /></div></>;
  else if (w.phase === "locked") body = <Unlock />;
  else {
    body = view === "receive" ? <Receive back={back} />
      : view === "add" ? <Add back={back} />
      : view === "send" ? <Send back={back} />
      : view === "withdraw" ? <Withdraw back={back} />
      : view === "activity" ? <ActivityScreen />
      : view === "settings" ? <Settings />
      : view === "payroll" ? <Payroll />
      : <Home go={go} tab={tab} />;
  }
  const rooted = w.phase === "ready" && ob !== "restore" && ROOTS.includes(view);
  return (
    <div className={rooted ? "app has-nav" : "app"}>
      <main id="main">{body}</main>
      {rooted ? <TabBar view={view} tab={tab} /> : null}
    </div>
  );
}
