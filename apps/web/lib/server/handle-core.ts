// $handle directory core (audit HIGH 9). Records are signed by the view key
// inside the batin1 address they name; the server stores and returns the
// signature and payers verify it on-device. The old bearer claim secret is
// gone: claiming/updating proves view-key ownership by signature, so there
// is no plaintext secret in localStorage to steal or survive a forget.
// Legacy unsigned records (pre-slice) still resolve but are flagged
// verified:false; the owner upgrades one by re-claiming with a signature.
import { createHash } from "node:crypto";
import { normalizeHandle, verifyHandleRecord, handleRecordMessage, HANDLE_DOMAIN } from "../../../../packages/sdk/src/directory.ts";
import { decodeAddress } from "../../../../packages/sdk/src/keys.ts";
import { verifyAuth } from "../../../../packages/sdk/src/auth.ts";
import type { BackupStore } from "./backup-store-core.ts";

export interface HandleResult { status: number; body: Record<string, unknown> }
const r = (status: number, body: Record<string, unknown>): HandleResult => ({ status, body });
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const RESERVED_HANDLES = new Set(["batin", "admin", "support", "official", "help", "security", "team", "pay", "checkout", "merchant", "wallet", "godwin", "gloam", "circle", "usdc", "system", "root", "api", "www"]);

interface HandleBlob { handle: string; displayName: string; address: string; sig?: string }

export async function handleAction(store: BackupStore, b: any, now = new Date()): Promise<HandleResult> {
  let handle: string;
  try { handle = normalizeHandle(String(b?.handle ?? "")); }
  catch { return r(400, { error: "Handle must be 3-20 letters, numbers or underscores." }); }
  if (RESERVED_HANDLES.has(handle)) return r(400, { error: "That handle is reserved." });
  const id = hash("batin-handle-v1\0" + handle);
  const existing = (await store.get(id).catch(() => null))?.blob as HandleBlob | undefined;
  const verified = (blob: HandleBlob) => verifyHandleRecord(blob.handle, blob.displayName, blob.address, blob.sig);

  if (b.action === "lookup") {
    if (!existing?.address) return r(404, { error: "That handle is not registered on Batin yet." });
    return r(200, {
      handle, displayName: existing.displayName, address: existing.address,
      sig: existing.sig ?? null, verified: verified(existing),
    });
  }

  if (b.action === "claim" || b.action === "update") {
    const address = String(b.address || "");
    try { decodeAddress(address); }
    catch { return r(400, { error: "Unlock/create your Batin wallet first." }); }
    const displayName = String(b.displayName || "").trim().slice(0, 40);
    if (!displayName) return r(400, { error: "Add the name payers should see." });
    // The new record must be signed by the address it names.
    if (!verifyHandleRecord(handle, displayName, address, b.sig)) {
      return r(403, { error: "This claim is not signed by that wallet. Unlock the wallet that owns the address and try again." });
    }
    if (existing?.address && existing.address !== address) {
      // Moving a handle to a new address needs the CURRENT owner's
      // signature over the new record too (b.moveSig), so a stolen name
      // cannot be repointed by the thief's own signature alone.
      let moveOk = false;
      try { moveOk = verifyAuth(existing.address, HANDLE_DOMAIN, handleRecordMessage(handle, displayName, address), b.moveSig); } catch { moveOk = false; }
      if (!moveOk) {
        return r(409, { error: "That handle is taken." });
      }
    }
    const blob: HandleBlob = { handle, displayName, address, sig: String(b.sig) };
    await store.put(id, { blob, writeTokenHash: hash(address), updatedAt: now.toISOString() });
    return r(existing?.address ? 200 : 201, {
      ok: true, handle, displayName, address, sig: blob.sig, verified: true,
      alreadyYours: !!existing?.address && existing.address === address,
    });
  }
  return r(400, { error: "bad action" });
}

