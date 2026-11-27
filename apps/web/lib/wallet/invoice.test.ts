import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceStatus, dueText, asInvoice } from "./invoice.ts";

test("invoice status reads the due date", () => {
  assert.deepEqual(invoiceStatus({ ref: "A1", due: "2026-12-01" }, "2026-12-03"), { text: "Overdue by 2 days", late: true });
  assert.deepEqual(invoiceStatus({ ref: "A1", due: "2026-12-01" }, "2026-12-01"), { text: "Due today", late: false });
  assert.equal(invoiceStatus({ ref: "A1", due: "2026-12-01" }, "2026-11-20").text, "Due 1 Dec 2026");
  assert.equal(dueText("2026-02-09"), "9 Feb 2026");
  assert.deepEqual(asInvoice("INV-3 · due 2026-12-01"), { ref: "INV-3", due: "2026-12-01" });
  assert.equal(asInvoice("Dinner on Friday"), null);
  assert.equal(asInvoice(""), null);
});
