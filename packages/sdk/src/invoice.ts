// Invoices. An invoice is an ordinary v1 payment request whose label carries a reference and a due
// date: "INV-0042 · due 2026-12-01". The link format does not change, so every existing wallet can
// pay it. For a backend that must know WHICH invoice was paid, `invoiceKeys` gives each invoice its
// own receiving address, derived from the merchant's seed: a note that arrives there pays that
// invoice and nothing else. The payer learns nothing extra; the address is unlinkable to the others.
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "./bytes.ts";
import { deriveKeys, type AccountKeys } from "./keys.ts";
import { REQUEST_LABEL_MAX } from "./request.ts";

export interface InvoiceInfo { ref: string; due?: string }
const SEP = " · due ";
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,23}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeRef(ref: string): string {
  const r = ref.trim();
  if (!REF.test(r)) throw new TypeError("reference: 1 to 24 letters, digits, . _ / -, starting with a letter or digit");
  return r;
}

function validDate(d: string): boolean {
  if (!DATE.test(d)) return false;
  const t = new Date(d + "T00:00:00Z");
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

/** The request label for an invoice. Fits the 48-byte request label. */
export function invoiceLabel(i: InvoiceInfo): string {
  const ref = normalizeRef(i.ref);
  if (i.due !== undefined && !validDate(i.due)) throw new TypeError("due must be YYYY-MM-DD");
  const label = i.due ? ref + SEP + i.due : ref;
  if (utf8ToBytes(label).length > REQUEST_LABEL_MAX) throw new TypeError("invoice label too long");
  return label;
}

/** Reads a label written by invoiceLabel. Any other label returns null. */
export function parseInvoiceLabel(label: string): InvoiceInfo | null {
  const i = label.indexOf(SEP);
  const ref = i < 0 ? label : label.slice(0, i);
  const due = i < 0 ? undefined : label.slice(i + SEP.length);
  if (!REF.test(ref) || (due !== undefined && !validDate(due))) return null;
  return due ? { ref, due } : { ref };
}

/** Days past due on `today` (YYYY-MM-DD, UTC). Negative or zero means not overdue. */
export function daysOverdue(due: string, today = new Date().toISOString().slice(0, 10)): number {
  return Math.round((Date.parse(today + "T00:00:00Z") - Date.parse(due + "T00:00:00Z")) / 86_400_000);
}

/** Keys for one invoice's own receiving address. Same seed and reference, same address, on any machine. */
export function invoiceKeys(seed: Uint8Array, ref: string): AccountKeys {
  if (seed.length !== 32) throw new TypeError("seed must be 32 bytes");
  const child = hkdf(sha256, seed, utf8ToBytes("batin/v1/invoice"), utf8ToBytes(normalizeRef(ref)), 32);
  return deriveKeys(child);
}
