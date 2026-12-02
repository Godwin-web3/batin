"use client";
import { useEffect, useState } from "react";
import { formatTag, parseTag, verifyTag, type Tag } from "@batin/sdk";
import { rememberTag } from "@/lib/wallet/tags";
import { Top, Busy } from "./chrome";
import { short, useToast, haptic } from "./ui";
import { IconCheck, IconCopy, IconWarn } from "./icons";

export function TagEntry() {
  const [tag, setTag] = useState<Tag | null>(null);
  const [bad, setBad] = useState(false);
  const [kept, setKept] = useState(false);
  const [toast, say] = useToast();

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
        {!tag && !bad ? <Busy text="Opening the tag…" /> : null}
        {bad ? (
          <div className="notice rubric withicon" role="alert">
            <IconWarn width={20} height={20} aria-hidden="true" />
            <p><b>This tag link doesn't check out.</b>Don't pay it. Ask the person for their name or address another way.</p>
          </div>
        ) : null}
        {bad ? <a className="btn ghost block" href="/app">Open my wallet</a> : null}
        {tag ? (
          <>
            <div className="tagcard">
              <div className="nc-top">
                <span className="nc-av" aria-hidden="true">{tag.name.slice(0, 1).toUpperCase()}</span>
                <div className="nc-body">
                  <p className="label">Batin tag</p>
                  <p className="your-name" style={{ ["--n" as string]: tag.name.length + 1 }} title={`@${tag.name}`}>@{tag.name}</p>
                </div>
              </div>
              <div className="tc-foot">
                <span className="mono tc-addr">{short(tag.address, 8)}</span>
                {kept ? <span className="kept"><IconCheck width={14} height={14} aria-hidden="true" /> Saved on this device</span> : null}
              </div>
            </div>
            <p className="intro">This name was signed for one Batin address. This device will use it the next time you send to @{tag.name}. It is not a directory, and the name is not on Sei.</p>
            <div className="share-row">
              <a className="btn" href="/app">Pay this tag</a>
              <button className="btn ghost sq" type="button" aria-label="Copy tag link" title="Copy tag link" onClick={() => { void navigator.clipboard.writeText(formatTag(tag, location.origin)).then(() => { haptic(); say("Tag link copied."); }, () => say("Couldn't copy. Long-press the address bar instead.")); }}><IconCopy width={18} height={18} aria-hidden="true" /></button>
            </div>
          </>
        ) : null}
        {toast}
      </div></main></div>
    </div>
  );
}
