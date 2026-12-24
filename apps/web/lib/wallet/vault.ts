// On-device wallet storage. The plain seed exists only in memory while unlocked. On disk it is sealed
// one or both ways:
//   prfWrapped  : with a key derived from the passkey's WebAuthn PRF secret (one-tap start)
//   passWrapped : with the passphrase (scrypt N=2^17 -> AES-256-GCM); needed for the backup file
// A one-tap wallet starts passkey-only. The backup step adds the passphrase seal and exports the file.
// Wallets made before v2 stored the backup file itself; loadVault migrates them in place.
import {
  generateSeed, prfWrap, prfUnwrap, passWrap, passUnwrap, fromB64url, b64url,
  type BackupFile, type Wrapped, type PassWrapped,
} from "@batin/sdk";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes, bytesToHex } from "@noble/hashes/utils.js";
import { privateKeyToAccount } from "viem/accounts";
import { VAULT_KEY, passkeySecret, type NewWalletHow } from "./quick";

export interface StoredVault {
  v: 2;
  createdAt: string;
  backupSavedAt?: string;
  /** When the sealed seed was last uploaded as a passkey cloud backup (see docs/passkey-cloud-backup.md). */
  passkeyBackupAt?: string;
  /** When the last passkey-backup upload failed, so the app can say so plainly instead of guessing. */
  passkeyBackupFailedAt?: string;
  /** `madeHere` is false when the passkey came in a backup file from another device. */
  passkey?: { rpId: string; credentialId: string; madeHere: boolean };
  prfWrapped?: Wrapped;
  passWrapped?: PassWrapped;
}

export function loadVault(): StoredVault | null {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (v?.v === 2 && (v.prfWrapped || v.passWrapped)) return v;
    if (v?.v === 1 && v.backup?.format === "batin-backup") {
      const m: StoredVault = { v: 2, createdAt: v.createdAt, backupSavedAt: v.backupSavedAt, passWrapped: v.backup.passWrapped };
      if (v.passkey && v.backup.prfWrapped) { m.passkey = { ...v.passkey, madeHere: true }; m.prfWrapped = v.backup.prfWrapped; }
      saveVault(m);
      return m;
    }
    return null;
  } catch { return null; }
}
export function saveVault(v: StoredVault) { localStorage.setItem(VAULT_KEY, JSON.stringify(v)); }
export function forgetDevice() {
  // Every batin.* key, not just batin.v1.*: the legacy plaintext handle
  // secret (batin.handle.secret.*) and event cache (batin.v2.events.*)
  // survived the old prefix. See lib/wallet/device-keys.ts.
  for (const k of Object.keys(localStorage)) if (k.startsWith("batin.") || k.startsWith("batin-")) localStorage.removeItem(k);
  try { for (const k of Object.keys(sessionStorage)) if (k.startsWith("batin.") || k.startsWith("batin-")) sessionStorage.removeItem(k); } catch { /* ignore */ }
}

export type NewWallet = NewWalletHow;

export async function createVault(how: NewWallet) {
  const seed = generateSeed();
  const v: StoredVault = { v: 2, createdAt: new Date().toISOString() };
  if ("prf" in how) {
    v.prfWrapped = await prfWrap(seed, how.prf.prfOutput, how.prf.credentialId);
    v.passkey = { rpId: how.prf.rpId, credentialId: b64url(how.prf.credentialId), madeHere: true };
  } else {
    if (how.passphrase.length < 12) throw new Error("Use at least 12 characters.");
    v.passWrapped = await passWrap(seed, how.passphrase);
  }
  // sanity: the seal must open before we keep it
  if (v.prfWrapped && "prf" in how) await prfUnwrap(v.prfWrapped, how.prf.prfOutput, how.prf.credentialId);
  saveVault(v);
  return { seed, vault: v };
}

export class PasskeyProblem extends Error {
  constructor(message: string, public kind: "cancelled" | "missing" | "no-prf" | "wrong") { super(message); }
}

export async function unlockWithPasskey(v: StoredVault): Promise<Uint8Array> {
  if (!v.passkey || !v.prfWrapped) throw new PasskeyProblem("This wallet doesn't use a passkey on this phone.", "missing");
  const id = fromB64url(v.passkey.credentialId);
  const r = await passkeySecret(v.passkey.rpId, id);
  if (r.kind === "cancelled") {
    throw new PasskeyProblem(v.passkey.madeHere
      ? "The passkey didn't open. You may have cancelled it, or it was removed from this phone."
      : "This phone doesn't seem to have the passkey for this wallet. It was made on another device and hasn't synced here, or it was deleted.", v.passkey.madeHere ? "cancelled" : "missing");
  }
  if (r.kind === "missing") throw new PasskeyProblem("This phone doesn't have the passkey for this wallet.", "missing");
  if (r.kind === "no-prf") throw new PasskeyProblem("The passkey opened but didn't return the secret that seals the wallet. This browser may not support it.", "no-prf");
  try { return await prfUnwrap(v.prfWrapped, r.prfOutput, id); }
  catch { throw new PasskeyProblem("That passkey isn't the one this wallet was sealed with.", "wrong"); }
}

export async function unlockWithPassphrase(v: StoredVault, passphrase: string): Promise<Uint8Array> {
  if (!v.passWrapped) throw new Error("This wallet has no passphrase yet. Unlock with the passkey.");
  try { return await passUnwrap(v.passWrapped, passphrase); }
  catch { throw new Error("That passphrase doesn't open this wallet."); }
}

/** Adds (or replaces) the passphrase seal. The seed must be unlocked. */
export async function setPassphrase(seed: Uint8Array, passphrase: string): Promise<StoredVault> {
  if (passphrase.length < 12) throw new Error("Use at least 12 characters.");
  const v = loadVault();
  if (!v) throw new Error("No wallet on this device.");
  v.passWrapped = await passWrap(seed, passphrase);
  if (!(await passUnwrap(v.passWrapped, passphrase).then(() => true, () => false))) throw new Error("Sealing failed; nothing was changed.");
  saveVault(v);
  return v;
}

/** Seals the seed with a new passkey on this phone (after a restore, or to replace a lost one). */
export async function addPasskey(seed: Uint8Array, prf: { rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array }): Promise<StoredVault> {
  const v = loadVault();
  if (!v) throw new Error("No wallet on this device.");
  v.prfWrapped = await prfWrap(seed, prf.prfOutput, prf.credentialId);
  v.passkey = { rpId: prf.rpId, credentialId: b64url(prf.credentialId), madeHere: true };
  saveVault(v);
  return v;
}

export async function importBackup(file: BackupFile, passphrase: string): Promise<{ seed: Uint8Array; vault: StoredVault }> {
  if (file?.format !== "batin-backup" || file.version !== 1 || !file.passWrapped) throw new Error("This file isn't a Batin backup.");
  let seed: Uint8Array;
  try { seed = await passUnwrap(file.passWrapped, passphrase); } catch { throw new Error("That passphrase doesn't open this backup."); }
  const v: StoredVault = { v: 2, createdAt: file.createdAt, backupSavedAt: new Date().toISOString(), passWrapped: file.passWrapped };
  // the passkey seal in the file belongs to whichever phone made it; it works here only if that passkey synced
  if (file.credentialId && file.prfWrapped) { v.passkey = { rpId: location.hostname, credentialId: file.credentialId, madeHere: false }; v.prfWrapped = file.prfWrapped; }
  saveVault(v);
  return { seed, vault: v };
}

/** Adopt a wallet restored from passkey cloud backup: the cloud blob becomes this device's passkey seal. */
export function importCloudBackup(
  seed: Uint8Array,
  blob: { createdAt: string; prfWrapped: Wrapped },
  prf: { rpId: string; credentialId: Uint8Array },
): { seed: Uint8Array; vault: StoredVault } {
  const v: StoredVault = {
    v: 2,
    createdAt: blob.createdAt,
    passkeyBackupAt: new Date().toISOString(),
    passkey: { rpId: prf.rpId, credentialId: b64url(prf.credentialId), madeHere: false },
    prfWrapped: blob.prfWrapped,
  };
  saveVault(v);
  return { seed, vault: v };
}

export function backupFile(v: StoredVault): BackupFile {
  if (!v.passWrapped) throw new Error("Choose a backup passphrase first.");
  const b: BackupFile = { format: "batin-backup", version: 1, createdAt: v.createdAt, passWrapped: v.passWrapped };
  if (v.passkey && v.prfWrapped) { b.credentialId = v.passkey.credentialId; b.prfWrapped = v.prfWrapped; }
  return b;
}

export function backupBlob(v: StoredVault): File {
  const name = `batin-backup-${v.createdAt.slice(0, 10)}.json`;
  return new File([JSON.stringify(backupFile(v), null, 2) + "\n"], name, { type: "application/json" });
}

/** Saves the backup file through the share sheet where possible, else as a download. */
export async function shareBackup(v: StoredVault): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = backupBlob(v);
  const nav: any = navigator;
  if (nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: "Batin backup", text: "Encrypted Batin wallet backup. It opens only with your passphrase." });
      return "shared";
    } catch (e: any) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return "downloaded";
}

// ------------------------------------------------------------------ app-level derived keys (not protocol keys)
// The entry account is an ordinary Sei EVM account used to fund deposits and to receive refunds.
//   entryKey = HKDF-SHA256(seed, salt="batin/app/v1/entry", info="evm:0", L=32)
// It is public by nature: every deposit from it is linked to it.
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
export function entryAccount(seed: Uint8Array, index = 0) {
  for (let ctr = 0; ctr < 8; ctr++) {
    const k = hkdf(sha256, seed, utf8ToBytes("batin/app/v1/entry"), utf8ToBytes(`evm:${index}${ctr ? ":" + ctr : ""}`), 32);
    const n = BigInt("0x" + bytesToHex(k));
    if (n > 0n && n < N) return privateKeyToAccount(`0x${bytesToHex(k)}`);
  }
  throw new Error("could not derive entry account");
}

/** Local activity log key: HKDF(seed, salt="batin/app/v1/local", info="activity"). */
export function localKey(seed: Uint8Array): Uint8Array {
  return hkdf(sha256, seed, utf8ToBytes("batin/app/v1/local"), utf8ToBytes("activity"), 32);
}
