// Client payment-redirection defences (audit Slice B, HIGH 8/9 + mediums).
// Names ($handle, +phone, @tag, shield addresses, payslip signers) resolve
// through parties this device does not control. The rules here:
//  - every resolution shows a fingerprint (SDK addressFingerprint),
//  - the first address seen for a name is pinned on this device,
//  - a later different address is a loud change the user must confirm,
//    never a silent overwrite.
import { addressFingerprint } from "../../../../packages/sdk/src/directory.ts";
import { keccak256, toBytes } from "viem";

export { addressFingerprint };

export type PinKind = "handle" | "phone" | "tag" | "name" | "shield" | "payslip" | "stellar-deposit";
export interface Pin { address: string; fingerprint: string; at: string }
export type PinCheck =
  | { status: "new"; fingerprint: string }
  | { status: "same"; fingerprint: string }
  | { status: "changed"; fingerprint: string; oldFingerprint: string; oldAddress: string };

const PIN_KEY = "batin.v1.pins";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | null => { try { return localStorage; } catch { return null; } };

function readPins(s: Store | null): Record<string, Pin> {
  try {
    const raw = s?.getItem(PIN_KEY);
    const o = raw ? JSON.parse(raw) : {};
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}

const pinId = (kind: PinKind, key: string) => `${kind}:${key.trim().toLowerCase()}`;

/** Compare a resolved address with the pinned one. Does not write. */
/** Fingerprint for pinning any address string (batin1 gets the SDK
 *  fingerprint; EVM/Stellar shield addresses get the same short hash). */
export function pinFingerprint(address: string): string {
  try { return addressFingerprint(address); } catch { /* not a batin1 address */ }
  const hex = keccak256(toBytes(`batin-pin-v1\n${address}`)).slice(2, 18);
  return [hex.slice(0, 4), hex.slice(4, 8), hex.slice(8, 12), hex.slice(12, 16)].join("-");
}

export function checkPin(kind: PinKind, key: string, address: string, s: Store | null = store()): PinCheck {
  const fingerprint = pinFingerprint(address);
  const pin = readPins(s)[pinId(kind, key)];
  if (!pin) return { status: "new", fingerprint };
  if (pin.address === address) return { status: "same", fingerprint };
  return { status: "changed", fingerprint, oldFingerprint: pin.fingerprint, oldAddress: pin.address };
}

/** Pin (or, after explicit user confirmation, re-pin) a name → address. */
export function confirmPin(kind: PinKind, key: string, address: string, s: Store | null = store()): Pin {
  const pin: Pin = { address, fingerprint: pinFingerprint(address), at: new Date().toISOString() };
  if (s) {
    const pins = readPins(s);
    pins[pinId(kind, key)] = pin;
    try { s.setItem(PIN_KEY, JSON.stringify(pins)); } catch { /* pinning is best-effort storage */ }
  }
  return pin;
}

/** Shield-address binding: EVM shield addresses are derived locally from the
 *  receiver (CREATE2 escrow), so a solver-returned address that differs is
 *  never used. Stellar has no local derivation (operator account), so it is
 *  pinned first-seen and a change needs explicit confirmation. */
export function bindShieldAddress(
  derived: string | null,
  solverReturned: string | null,
  pin: PinCheck | null,
): { address: string | null; trust: "derived" | "pinned" | "unpinned" | "changed" | "mismatch"; warning: string | null } {
  if (derived) {
    if (solverReturned && solverReturned.toLowerCase() !== derived.toLowerCase()) {
      return {
        address: derived, trust: "mismatch",
        warning: "The shield service returned a different address than the one derived from your wallet on this device. The derived address is shown; the service's address was ignored. Do not send to any other address it may have shown you elsewhere.",
      };
    }
    return { address: derived, trust: "derived", warning: null };
  }
  if (!solverReturned) return { address: null, trust: "unpinned", warning: null };
  if (pin?.status === "changed") {
    return {
      address: pin.oldAddress, trust: "changed",
      warning: `This shield address changed since you last saw it (was ${pin.oldFingerprint}, service now says a different address). The old address is shown. Only accept the new one if you rotated it yourself.`,
    };
  }
  return {
    address: solverReturned, trust: pin?.status === "same" ? "pinned" : "unpinned",
    warning: pin?.status === "same" ? null
      : "This address comes from Batin's shield service and cannot be derived on this device. It is pinned now; Batin will warn you if it ever changes.",
  };
}

/** Classify a scanned/pasted URL: known Batin routes on this origin open
 *  in-app; anything else is external and needs an origin confirmation.
 *  A Batin-looking path on a foreign origin is external, never trusted. */
export function classifyPayUrl(
  raw: string,
  origin: string,
): { kind: "batin"; path: string } | { kind: "external"; url: string; origin: string } | { kind: "invalid" } {
  const s = raw.trim();
  if (!s) return { kind: "invalid" };
  let u: URL;
  try { u = new URL(s, origin); } catch { return { kind: "invalid" }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { kind: "invalid" };
  const batinPath = /^\/(c|claim|r|t|request|checkout|handle|phone|payslip|v)(\/|$)/.test(u.pathname);
  if (u.origin === origin && batinPath) return { kind: "batin", path: u.pathname + u.search + u.hash };
  if (u.origin === origin) return { kind: "batin", path: u.pathname + u.search + u.hash };
  return { kind: "external", url: u.toString(), origin: u.origin };
}

/** Explorer origins this build trusts for tx links, by chain id. A solver
 *  response may not invent an explorer (phishing / false-paid pages). */
export const EXPLORER_ALLOWLIST: Record<number, string> = {
  1328: "https://testnet.seiscan.io",
  84532: "https://sepolia.basescan.org",
  99801: "https://elysium.kinetiq.xyz/testnet-explorer",
  97: "https://testnet.bscscan.com",
  11142220: "https://celo-sepolia.blockscout.com",
  46630: "https://explorer.testnet.chain.robinhood.com",
};

/** Tx link from the allowlist only; solver-supplied explorerUrl is used
 *  solely when its origin matches the allowlisted origin for that chain. */
export function explorerTxUrl(chainId: number, hash: string, solverExplorerUrl?: string | null): string | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return null;
  const base = EXPLORER_ALLOWLIST[chainId];
  if (!base) return null;
  if (solverExplorerUrl) {
    try {
      if (new URL(solverExplorerUrl).origin !== new URL(base).origin) return `${base}/tx/${hash}`;
    } catch { return `${base}/tx/${hash}`; }
  }
  return `${base}/tx/${hash}`;
}

/** Verify a directory lookup result on-device and check its pin. The
 *  server's own "verified" flag is never trusted; `verify` re-checks the
 *  view-key signature here. Unsigned legacy records come back
 *  verified:false and must be shown as such. */
export function checkDirectoryRecord(
  kind: PinKind, key: string, address: string, verify: () => boolean,
): { verified: boolean; pin: PinCheck; fingerprint: string } {
  let verified = false;
  try { verified = verify(); } catch { verified = false; }
  const pin = checkPin(kind, key, address);
  return { verified, pin, fingerprint: pin.fingerprint };
}

export function directoryWarning(verified: boolean, pin: PinCheck): string | null {
  if (pin.status === "changed") {
    return `This name paid a different address last time (fingerprint ${pin.oldFingerprint}). It now resolves to ${pin.fingerprint}. Only continue if they told you they moved.`;
  }
  if (!verified) {
    return "This directory record is not signed by the wallet it names (older record). Batin cannot prove the directory did not swap the address. Check the fingerprint with them another way before paying.";
  }
  return null;
}
