"use client";
import { useState } from "react";
import { useWallet } from "./WalletProvider";
import { useViews } from "./op";
import { Welcome, CreateFlow, RestoreFlow, Unlock } from "./Onboarding";
import { Home, Receive, Add, Send, Withdraw, ActivityScreen, Settings, type View } from "./Screens";
import { Top } from "./ui";

export function AppShell() {
  const w = useWallet();
  const { view, go, back } = useViews<View>("home");
  const [ob, setOb] = useState<"welcome" | "create" | "restore">("welcome");
  let body: React.ReactNode;
  if (ob === "create") body = <CreateFlow onDone={() => setOb("welcome")} onBack={() => setOb("welcome")} />;
  else if (w.phase === "loading") body = <><Top /><div className="app-col"><div className="screen"><p className="tiny">Opening…</p></div></div></>;
  else if (w.phase === "none") {
    body = ob === "restore" ? <RestoreFlow onDone={() => setOb("welcome")} onBack={() => setOb("welcome")} />
      : <><Top /><div className="app-col"><Welcome onCreate={() => setOb("create")} onRestore={() => setOb("restore")} /></div></>;
  } else if (w.phase === "locked") body = <Unlock />;
  else {
    body = view === "receive" ? <Receive back={back} />
      : view === "add" ? <Add back={back} />
      : view === "send" ? <Send back={back} />
      : view === "withdraw" ? <Withdraw back={back} />
      : view === "activity" ? <ActivityScreen back={back} />
      : view === "settings" ? <Settings back={back} />
      : <Home go={go} />;
  }
  return <div className="app"><main id="main">{body}</main></div>;
}
