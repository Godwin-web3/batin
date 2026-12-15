// QR cash: a claim link printed as a bearer note. The QR carries the same
// secret as a payment link; whoever scans first claims it. Expiry here is a
// printed promise, not an on-chain rule: after the date the sender is
// expected to take the note back (reclaim), which is what actually voids it.
export const DENOMINATIONS = [1, 5, 10, 20] as const;
export const EXPIRY_DAYS = [7, 30, 90] as const;

export function expiryDate(days: number, from = new Date()): Date {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return d;
}

export function expiryText(days: number, from = new Date()): string {
  return expiryDate(days, from).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

/** Short human serial from the link secret tail, for matching paper to Activity. Never the secret itself. */
export function noteSerial(url: string): string {
  const frag = url.split("#")[1] ?? url;
  return frag.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "------";
}

export function isDenomination(v: number): boolean {
  return (DENOMINATIONS as readonly number[]).includes(v);
}
