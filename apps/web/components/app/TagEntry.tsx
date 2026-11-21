"use client";
import { useEffect, useState } from "react";
import { formatTag, parseTag, verifyTag, type Tag } from "@batin/sdk";
import { rememberTag } from "@/lib/wallet/tags";
import { Top } from "./chrome";
import { short } from "./ui";

export function TagEntry() {
  const [tag, setTag] = useState<Tag | null>(null);
  const [bad, setBad] = useState(false);
  const [kept, setKept] = useState(false);

  useEffect(() => {
    const parsed = parseTag(location.hash);
    if (!parsed || !verifyTag(parsed)) { setBad(true); return; }
    setTag(parsed);
    try { rememberTag(parsed); setKept(true); } catch { setBad(true); }
  }, []);

  return (
    <div className="app">
      <Top title="Tag" />
      <div className="app-col"><main id="main"><div className="screen">
        {!tag && !bad ? <p className="tiny">Opening the tag…</p> : null}
        {bad ? <p className="field err" role="alert">This tag link doesn't check out. Don't pay it.</p> : null}
        {tag ? (
          <>
            <h2>@{tag.name}</h2>
            <p className="intro">This name was signed for one Batin address. This phone will use it the next time you send to @{tag.name}. It is not a directory, and the name is not on Sei.</p>
            <p className="addr evm">{short(tag.address, 10)}</p>
            <p className="tiny">{kept ? "Saved on this phone." : ""}</p>
            <a className="btn block" href="/app">Pay this tag</a>
            <button className="btn ghost block" type="button" onClick={() => { void navigator.clipboard.writeText(formatTag(tag, location.origin)); }}>Copy tag link</button>
          </>
        ) : null}
      </div></main></div>
    </div>
  );
}
