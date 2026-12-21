// The light half of the wallet: what the welcome screen needs before the SDK, prover and curve code
// load. No imports on purpose. WebAuthn calls live here so they run inside the tap that asked for them
// (Safari refuses a passkey prompt that isn't tied to a user gesture).

export const VAULT_KEY = "batin.v1.vault";

/** True if this browser already holds a Batin wallet (sealed). Never reads the seed. */
export function hasVault(): boolean {
  try { return !!localStorage.getItem(VAULT_KEY); } catch { return false; }
}

/** PRF eval input, SHA-256("sei-private-pay/v1/prf-wrap"). Same constant as the SDK's PRF_SALT. */
const PRF_SALT_HEX = "c8943cfb1063b1905b6fac55466910da9c0d4379921a6f7c6ffdb3396d07fc6d";
const hexBytes = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));
export const PRF_SALT = hexBytes(PRF_SALT_HEX);
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export type NewWalletHow =
  | { prf: { rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array } }
  | { passphrase: string };

export type PasskeyResult =
  | { kind: "ready"; rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array }
  // the passkey was made, but this browser only hands out the PRF secret on sign-in, which needs another tap
  | { kind: "needs-tap"; rpId: string; credentialId: Uint8Array }
  // the passkey was made but the authenticator has no PRF: it can't seal the wallet
  | { kind: "no-prf"; reason: string }
  | { kind: "cancelled" }
  | { kind: "unavailable"; reason: string };

export function webauthnAvailable(): boolean {
  return typeof window !== "undefined" && !!(window as any).PublicKeyCredential && !!navigator.credentials?.create;
}

/** Create a platform passkey asking for PRF. Must be called straight from a click handler. Never throws. */
export async function createPasskey(signal?: AbortSignal): Promise<PasskeyResult> {
  if (!webauthnAvailable()) return { kind: "unavailable", reason: "This browser can't make passkeys." };
  const rpId = location.hostname;
  const name = `Batin wallet ${new Date().toISOString().slice(0, 10)}`;
  let cred: any;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: "Batin (testnet)" },
        user: { id: rand(16), name, displayName: name },
        challenge: rand(32),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        // No platform-only restriction: on a PC the browser can offer Google Password Manager,
        // Windows Hello, or a phone. PRF is still checked below before anything is sealed.
        hints: ["client-device", "hybrid"],
        timeout: 120_000,
        extensions: { prf: { eval: { first: PRF_SALT } } } as any,
      } as any,
      signal,
    });
  } catch (e: any) {
    if (e?.name === "NotAllowedError" || e?.name === "AbortError") return { kind: "cancelled" };
    if (e?.name === "InvalidStateError") return { kind: "cancelled" };
    return { kind: "unavailable", reason: e?.name === "NotSupportedError" ? "This phone has no screen lock passkey available to the browser." : "The browser couldn't make a passkey." };
  }
  if (!cred) return { kind: "cancelled" };
  const credentialId = new Uint8Array(cred.rawId);
  const ext = cred.getClientExtensionResults?.() ?? {};
  const first = ext.prf?.results?.first;
  if (first) return { kind: "ready", rpId, credentialId, prfOutput: new Uint8Array(first) };
  if (ext.prf?.enabled === false) return { kind: "no-prf", reason: "This passkey provider doesn't support the secret Batin needs (WebAuthn PRF)." };
  // enabled === true, or the browser didn't say: try a sign-in (another tap)
  return { kind: "needs-tap", rpId, credentialId };
}

/** Ask an existing passkey for its PRF secret. Must be called from a click handler. */
export async function passkeySecret(rpId: string, credentialId: Uint8Array): Promise<
  { kind: "ok"; prfOutput: Uint8Array } | { kind: "cancelled" } | { kind: "missing" } | { kind: "no-prf" }
> {
  if (!webauthnAvailable()) return { kind: "missing" };
  let a: any;
  try {
    a = await navigator.credentials.get({
      publicKey: {
        rpId, challenge: rand(32), userVerification: "required", timeout: 120_000,
        allowCredentials: [{ type: "public-key", id: credentialId as BufferSource }],
        extensions: { prf: { eval: { first: PRF_SALT } } } as any,
      },
    });
  } catch (e: any) {
    // Browsers report "no matching passkey on this device" and "you cancelled" with the same NotAllowedError,
    // on purpose (privacy). We say both in plain words and offer the passphrase.
    if (e?.name === "NotAllowedError" || e?.name === "AbortError") return { kind: "cancelled" };
    return { kind: "missing" };
  }
  const first = a?.getClientExtensionResults?.()?.prf?.results?.first;
  return first ? { kind: "ok", prfOutput: new Uint8Array(first) } : { kind: "no-prf" };
}

/**
 * Restore with passkey on a fresh device: no credential id known yet, so let the platform offer
 * any discoverable Batin passkey synced to this device, and ask it for the PRF secret.
 * Must be called from a click handler.
 */
export async function discoverPasskey(): Promise<
  | { kind: "ok"; rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array }
  | { kind: "cancelled" } | { kind: "missing" } | { kind: "no-prf" }
> {
  if (!webauthnAvailable()) return { kind: "missing" };
  const rpId = location.hostname;
  let a: any;
  try {
    a = await navigator.credentials.get({
      publicKey: {
        rpId, challenge: rand(32), userVerification: "required", timeout: 120_000,
        hints: ["client-device", "hybrid"],
        extensions: { prf: { eval: { first: PRF_SALT } } } as any,
      } as any,
    });
  } catch (e: any) {
    if (e?.name === "NotAllowedError" || e?.name === "AbortError") return { kind: "cancelled" };
    return { kind: "missing" };
  }
  if (!a?.rawId) return { kind: "missing" };
  const first = a.getClientExtensionResults?.()?.prf?.results?.first;
  if (!first) return { kind: "no-prf" };
  return { kind: "ok", rpId, credentialId: new Uint8Array(a.rawId), prfOutput: new Uint8Array(first) };
}

export function suggestPassphrase(): string {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(r, (x) => a[x % a.length]).join("").match(/.{4}/g)!.join("-");
}
