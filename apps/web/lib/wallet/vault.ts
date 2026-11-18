// On-device wallet storage. What is stored is exactly the backup file: the seed sealed with the
// passphrase (scrypt N=2^17 -> AES-256-GCM) and, if the passkey supports PRF, also sealed with a key
// derived from the passkey's PRF output. The plain seed exists only in memory while unlocked.
import { generateSeed, makeBackup, restoreBackup, createPrfPasskey, getPrfOutput, fromB64url, type BackupFile } from "@batin/sdk";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes, bytesToHex } from "@noble/hashes/utils.js";
import { privateKeyToAccount } from "viem/accounts";

const KEY = "batin.v1.vault";
export interface StoredVault {
  v: 1;
  backup: BackupFile;
  createdAt: string;
  backupSavedAt?: string;
  passkey?: { rpId: string; credentialId: string };
}

export function loadVault(): StoredVault | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return v?.v === 1 && v.backup?.format === "batin-backup" ? v : null;
  } catch { return null; }
}
export function saveVault(v: StoredVault) { localStorage.setItem(KEY, JSON.stringify(v)); }
export function forgetDevice() {
  for (const k of Object.keys(localStorage)) if (k.startsWith("batin.v1.")) localStorage.removeItem(k);
}

export async function prfSupported(): Promise<"yes" | "maybe" | "no"> {
  const PKC: any = (globalThis as any).PublicKeyCredential;
  if (!PKC || !navigator.credentials) return "no";
  try {
    if (typeof PKC.getClientCapabilities === "function") {
      const caps = await PKC.getClientCapabilities();
      if (caps && "extension:prf" in caps) return caps["extension:prf"] ? "yes" : "no";
    }
    if (typeof PKC.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
      return (await PKC.isUserVerifyingPlatformAuthenticatorAvailable()) ? "maybe" : "no";
    }
  } catch {}
  return "maybe";
}

/** Tries to create a platform passkey with PRF. Returns null (never throws) if PRF is unavailable. */
export async function tryPasskey(): Promise<{ credentialId: Uint8Array; prfOutput: Uint8Array; rpId: string } | null> {
  const rpId = location.hostname;
  try {
    const c = await createPrfPasskey({ id: rpId, name: "Batin (testnet)" }, `Batin wallet ${new Date().toISOString().slice(0, 10)}`);
    const prfOutput = c.prfOutput ?? (await getPrfOutput(rpId, c.credentialId));
    return { credentialId: c.credentialId, prfOutput, rpId };
  } catch {
    return null;
  }
}

export async function createVault(passphrase: string, prf: { credentialId: Uint8Array; prfOutput: Uint8Array; rpId: string } | null) {
  const seed = generateSeed();
  const backup = await makeBackup(seed, passphrase, prf ? { credentialId: prf.credentialId, prfOutput: prf.prfOutput } : undefined);
  const v: StoredVault = { v: 1, backup, createdAt: new Date().toISOString() };
  if (prf && backup.credentialId) v.passkey = { rpId: prf.rpId, credentialId: backup.credentialId };
  saveVault(v);
  return { seed, vault: v };
}

export async function unlockWithPasskey(v: StoredVault): Promise<Uint8Array> {
  if (!v.passkey) throw new Error("This wallet has no passkey. Use your passphrase.");
  const prfOutput = await getPrfOutput(v.passkey.rpId, fromB64url(v.passkey.credentialId));
  return restoreBackup(v.backup, { prfOutput });
}
export async function unlockWithPassphrase(v: StoredVault, passphrase: string): Promise<Uint8Array> {
  try {
    return await restoreBackup(v.backup, { passphrase });
  } catch (e: any) {
    if (/decrypt|tag|OperationError/i.test(String(e?.name) + String(e?.message))) throw new Error("That passphrase doesn't open this wallet.");
    throw e;
  }
}

export async function importBackup(file: BackupFile, passphrase: string): Promise<{ seed: Uint8Array; vault: StoredVault }> {
  if (file?.format !== "batin-backup" || file.version !== 1) throw new Error("This file isn't a Batin backup.");
  let seed: Uint8Array;
  try { seed = await restoreBackup(file, { passphrase }); } catch { throw new Error("That passphrase doesn't open this backup."); }
  // the passkey wrap in an imported file belongs to another device's passkey (or the same synced one)
  const v: StoredVault = { v: 1, backup: file, createdAt: file.createdAt, backupSavedAt: new Date().toISOString() };
  if (file.credentialId && file.prfWrapped) v.passkey = { rpId: location.hostname, credentialId: file.credentialId };
  saveVault(v);
  return { seed, vault: v };
}

export function backupBlob(v: StoredVault): File {
  const name = `batin-backup-${v.createdAt.slice(0, 10)}.json`;
  return new File([JSON.stringify(v.backup, null, 2) + "\n"], name, { type: "application/json" });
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
