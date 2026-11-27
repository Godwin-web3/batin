---
title: Statements and read-only access
group: Concepts
order: 19
description: Export a statement, or give an accountant a read-only, date-limited view of payments received.
---

## Statements

In **Settings → Records**, pick a date range (UTC):

- **Statement (CSV)** for a spreadsheet.
- **Statement (PDF)** opens a printable page. Use the share or print sheet to save it as a PDF.

A statement lists what this phone did (deposits, payments, links, withdrawals) and the payments it received. It comes from the phone's own records, so it is your record, not a proof.

## Read-only access for an accountant

**Make a read-only link** creates a link (or, for many payments, a file) for the notes you received in the date range. Whoever opens it at [/v](/v) sees each payment's amount and date and whether it has since been spent. Their browser checks every payment on Sei:

- the note's opening, with your address, must give the commitment;
- the commitment must sit at the stated leaf, in the stated block;
- the block's date must be inside the range.

It holds no spend key and no view key. It can't move money, and it shows nothing outside the dates.

What it can't do:

- prove you left nothing out;
- prove the "spent" mark (that needs your spend key to recompute);
- show who paid you or where money went next.

It names your Batin address, so whoever holds it can recognise that address in future. Why not a view key limited to dates? Batin's view key reads every note you ever received, at any time. A date-limited key would need a protocol change. Until then, the read-only link discloses exactly the notes in the range and nothing else.
