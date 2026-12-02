// Tags this phone has signed or opened. Public on purpose: a name and an address.
// Nothing here spends money. A tag is trusted only after its signature checks.
import { parseTag, verifyTag, type Tag } from "@batin/sdk";

const KEY = "batin.v1.tags";
const MINE = "batin.v1.my-tag";

function read(): Tag[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((t) => t && typeof t.name === "string" && verifyTag(t)) : [];
  } catch { return []; }
}

export function rememberTag(tag: Tag): void {
  if (!verifyTag(tag)) throw new Error("This tag doesn't match the address. Don't pay it.");
  const list = read().filter((t) => t.name !== tag.name);
  list.push(tag);
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function findTag(name: string): Tag | null {
  return read().find((t) => t.name === name) ?? null;
}

export function myTagName(): string | null {
  try { return localStorage.getItem(MINE); } catch { return null; }
}

export function rememberMine(tag: Tag): void {
  rememberTag(tag);
  localStorage.setItem(MINE, tag.name);
}

const LISTED = "batin.v1.listed-name";

export function rememberListed(address: string, name: string): void {
  localStorage.setItem(LISTED, JSON.stringify({ address, name }));
}

/** The name this phone listed for this address, if it listed one. */
export function myListedName(address: string): string | null {
  try {
    const raw = localStorage.getItem(LISTED);
    if (!raw) return null;
    if (raw.startsWith("{")) {
      const o = JSON.parse(raw) as { address?: string; name?: string };
      if (o.address === address && typeof o.name === "string" && /^[a-z][a-z0-9]{2,15}$/.test(o.name)) return o.name;
      return null;
    }
    return /^[a-z][a-z0-9]{2,15}$/.test(raw) ? raw : null;
  } catch { return null; }
}

export interface Payee { address: string; name: string | null; tag: import("@batin/sdk").Tag | null }

/** A batin1 address, a tag link, or a name this phone already opened. */
export function lookupPayee(input: string): Payee {
  const raw = input.trim();
  if (raw.startsWith("batin1")) {
    return { address: raw, name: null, tag: null };
  }
  const parsed = parseTag(raw);
  if (parsed) {
    if (!verifyTag(parsed)) throw new Error("This tag doesn't match the address. Don't pay it.");
    return { address: parsed.address, name: parsed.name, tag: parsed };
  }
  const name = raw.replace(/^@/, "").toLowerCase();
  if (!/^[a-z][a-z0-9]{2,15}$/.test(name)) throw new Error("Paste a batin1 address, or a tag this device has opened.");
  const saved = findTag(name);
  if (!saved) throw new Error("This device doesn't know that tag. Open their tag link once, or paste the address.");
  return { address: saved.address, name: saved.name, tag: null };
}
