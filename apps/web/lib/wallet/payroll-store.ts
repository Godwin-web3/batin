// The payroll book is encrypted with the same seed-derived key as the activity log.
// It holds names, amounts and claim links. Those links are cash. The chain does not have this file.
import { readSealed, writeSealed } from "./sealed-store";
import type { PayrollBook } from "./payroll";
import { normalizeSchedule } from "./payroll";

/** Two lists, kept apart: the business payroll, and the personal "pay several people" list. */
export type PayBookSlot = "payroll" | "split";
const keyOf = (slot: PayBookSlot) => (slot === "split" ? "batin.v1.split" : "batin.v1.payroll");
export const EMPTY_PAYROLL: PayrollBook = { draft: "", asset: 2, runs: [] };

export async function readPayroll(key: Uint8Array, slot: PayBookSlot = "payroll"): Promise<PayrollBook> {
  try {
    const book = await readSealed<PayrollBook>(key, keyOf(slot));
    if (!book) return EMPTY_PAYROLL;
    if (!book || !Array.isArray(book.runs)) return EMPTY_PAYROLL;
    return {
      draft: typeof book.draft === "string" ? book.draft : "",
      asset: book.asset === 1 ? 1 : 2,
      runs: book.runs.slice(0, 20),
      chain: ["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"].includes(book.chain ?? "") ? book.chain : "sei",
      employer: typeof book.employer === "string" ? book.employer.slice(0, 60) : "",
      period: typeof book.period === "string" ? book.period.slice(0, 40) : "",
      schedule: normalizeSchedule(book.schedule),
    };
  } catch { return EMPTY_PAYROLL; }
}

export async function writePayroll(key: Uint8Array, book: PayrollBook, slot: PayBookSlot = "payroll"): Promise<void> {
  const next = { ...book, runs: book.runs.slice(0, 20) };
  await writeSealed(key, keyOf(slot), next);
}
