// Invoices in the app: a request link whose label reads "REF · due YYYY-MM-DD" (batin-sdk 0.2).
import { parseInvoiceLabel, daysOverdue, type InvoiceInfo } from "../../../../packages/sdk/src/invoice.ts";
export { invoiceLabel, parseInvoiceLabel } from "../../../../packages/sdk/src/invoice.ts";

export function dueText(due: string): string {
  return new Date(due + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** A short status line for an invoice that isn't paid yet. */
export function invoiceStatus(i: InvoiceInfo, today = new Date().toISOString().slice(0, 10)): { text: string; late: boolean } {
  if (!i.due) return { text: "No due date", late: false };
  const d = daysOverdue(i.due, today);
  if (d > 0) return { text: `Overdue by ${d} day${d === 1 ? "" : "s"}`, late: true };
  if (d === 0) return { text: "Due today", late: false };
  return { text: `Due ${dueText(i.due)}`, late: false };
}

export const asInvoice = (label: string) => (label ? parseInvoiceLabel(label) : null);
