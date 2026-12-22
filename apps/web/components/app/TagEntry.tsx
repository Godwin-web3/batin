"use client";
import { useEffect, useState } from "react";
import { formatTag, parseTag, verifyTag, addressFingerprint, type Tag } from "@batin/sdk";
import { rememberTag, TagConflict } from "@/lib/wallet/tags";
import { Top, Busy } from "./chrome";
import { short, useToast, haptic } from "./ui";
import { IconCheck, IconCopy, IconWarn } from "./icons";

export function TagEntry() {
  const [tag, setTag] = useState<Tag | null>(null);
  const [bad, setBad] = useState(false);
  const [kept, setKept] = useState(false);
  const [conflict, setConflict] = useState<Tag | null>(null);
  const [toast, say] = useToast();

  useEffect(() => {
    const parsed = parseTag(location.hash);
    // The tag travels in the fragment; strip it so it does not sit in
    // history / get re-shared by accident.
    if (location.hash) history.replaceState(history.state, "", location.pathname);
    if (!parsed || !verifyTag(parsed)) { setBad(true); return; }
    setTag(parsed);
    try { rememberTag(parsed); setKept(true); }
    catch (e) {
      // HIGH 8: a different address for a known @name is never saved
      // silently. The old mapping stays until the user confirms below.
      if (e instanceof TagConflict) setConflict(e.existing);
      else setBad(true);
    }
  }, []);

  const acceptOverwrite = () => {
    if (!tag) return;
    try { rememberTag(tag, true); setKept(true); setConflict(null); say(`@${tag.name} now pays the new address.`); }
    catch { setBad(true); }
  };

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
        {tag && conflict ? (
          <div className="notice rubric" role="alert">
            <p><b>@{tag.name} already pays a different address on this device.</b></p>
            <p>Saved: <span className="mono">{short(conflict.address, 8)}</span> · fingerprint <span className="mono">{addressFingerprint(conflict.address)}</span></p>
            <p>This link: <span className="mono">{short(tag.address, 8)}</span> · fingerprint <span className="mono">{addressFingerprint(tag.address)}</span></p>
            <p>Nothing was changed. Only replace it if the person told you themselves, another way, that they moved. A tag link alone does not prove that.</p>
            <div className="row2">
              <a className="btn ghost" href="/app">Keep the saved address</a>
              <button className="btn" type="button" onClick={acceptOverwrite}>Replace with this link</button>
            </div>
          </div>
        ) : null}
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
            <p className="tiny">Fingerprint <span className="mono">{addressFingerprint(tag.address)}</span>. If @{tag.name} ever resolves to a different fingerprint, Batin will warn you before you pay.</p>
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
