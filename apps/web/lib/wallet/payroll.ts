// Private payroll is a list of ordinary private payments. No new circuit.
// A blank address is a claim link. Names and amounts never go on-chain.
// The list stays on this device; the chain sees one private transfer per person.

export const PAYROLL_CAP = 40;

export interface PayrollRow {
  line: number;
  name: string;
  address: string;
  amount: string;
  base: bigint;
  error?: string;
}

export interface ParsedPayroll {
  rows: PayrollRow[];
  fileError?: string;
}

export type LineStatus = "pending" | "paid" | "link" | "failed" | "skipped";

export interface StoredLine {
  line: number;
  name: string;
  address: string;
  amount: string;
  base: string;
  status: LineStatus;
  hash?: string;
  url?: string;
  error?: string;
}

export interface PayrollRun {
  id: string;
  at: string;
  asset: 1 | 2;
  lines: StoredLine[];
  stopped?: string;
}

export interface PayrollBook {
  draft: string;
  asset: 1 | 2;
  runs: PayrollRun[];
  /** A reminder on this phone. It never pays by itself. */
  schedule?: PayrollSchedule | null;
}

export type ScheduleEvery = "week" | "two-weeks" | "month" | "once";

export interface PayrollSchedule {
  every: ScheduleEvery;
  /** 0 Sunday … 6 Saturday. */
  weekday: number;
  /** 1–28. */
  monthDay: number;
  /** YYYY-MM-DD. Used when `every` is `once`. */
  onceOn: string;
  /** YYYY-MM-DD inclusive, or empty. */
  endOn: string;
  /** Human amount. Empty means no cap. */
  cap: string;
  /** YYYY-MM-DD of the payday this phone already ran or skipped. */
  settledOn: string;
}

const NAME = new Set(["name", "person", "who"]);
const ADDR = new Set(["address", "batin", "batin_address", "batin1", "to", "recipient", "wallet"]);
const AMT = new Set(["amount", "pay", "salary", "usdc", "sei"]);

export function parseAmount(s: string, decimals: number): bigint | null {
  const t = s.trim().replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [i, f = ""] = t.split(".");
  if (f.length > decimals) return null;
  const v = BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
  return v > 0n ? v : null;
}

export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === "," || c === "\t" || c === ";") { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

function isHeader(cells: string[]): boolean {
  return cells.some((c) => {
    const k = c.toLowerCase().replace(/\s+/g, "_");
    return NAME.has(k) || ADDR.has(k) || AMT.has(k);
  });
}

function headerIndex(cells: string[], set: Set<string>): number {
  return cells.findIndex((c) => set.has(c.toLowerCase().replace(/\s+/g, "_")));
}

/**
 * `checkAddress` returns an error string, or null when the address is a real batin1.
 * Empty addresses are claim links and are not passed to it.
 */
export function parsePayroll(
  text: string,
  decimals: number,
  checkAddress: (address: string) => string | null,
): ParsedPayroll {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const body: { line: number; cells: string[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;
    body.push({ line: i + 1, cells: csvCells(raw) });
  }
  if (!body.length) return { rows: [], fileError: "Add at least one person." };

  let start = 0;
  let nameAt = 0;
  let addrAt = 1;
  let amtAt = 2;
  let headed = false;
  if (isHeader(body[0].cells)) {
    headed = true;
    start = 1;
    nameAt = headerIndex(body[0].cells, NAME);
    addrAt = headerIndex(body[0].cells, ADDR);
    amtAt = headerIndex(body[0].cells, AMT);
    if (amtAt < 0) return { rows: [], fileError: "The header needs an amount column." };
  }

  const rows: PayrollRow[] = [];
  for (let i = start; i < body.length; i++) {
    const { line, cells } = body[i];
    let name = "";
    let address = "";
    let amount = "";
    if (headed) {
      name = nameAt >= 0 ? (cells[nameAt] ?? "") : "";
      address = addrAt >= 0 ? (cells[addrAt] ?? "") : "";
      amount = cells[amtAt] ?? "";
    } else if (cells.length >= 3) {
      name = cells[0] ?? "";
      address = cells[1] ?? "";
      amount = cells[cells.length - 1] ?? "";
    } else if (cells.length === 2) {
      amount = cells[1] ?? "";
      if ((cells[0] ?? "").startsWith("batin1")) address = cells[0] ?? "";
      else name = cells[0] ?? "";
    } else {
      rows.push({ line, name: "", address: "", amount: cells[0] ?? "", base: 0n, error: "Each row needs a name or an address, and an amount." });
      continue;
    }
    name = name.trim();
    address = address.trim();
    const base = parseAmount(amount, decimals);
    let error: string | undefined;
    if (base === null) error = "Enter an amount above zero, like 1500 or 1500.50.";
    else if (address) error = checkAddress(address) ?? undefined;
    if (!name) name = address ? `Person ${rows.length + 1}` : `Link ${rows.length + 1}`;
    rows.push({ line, name, address, amount: amount.trim(), base: base ?? 0n, error });
  }
  if (!rows.length) return { rows, fileError: "Add at least one person." };
  if (rows.length > PAYROLL_CAP) {
    return { rows, fileError: `One run pays at most ${PAYROLL_CAP} people. This list has ${rows.length}. Split it.` };
  }
  return { rows };
}

/** Same note choice as a payment: smallest single note that covers, otherwise the two largest. */
function cover(notes: bigint[], need: bigint): bigint[] | null {
  const c = notes.filter((n) => n > 0n).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  for (const n of [...c].reverse()) if (n >= need) return [n];
  if (c.length >= 2 && c[0] + c[1] >= need) return [c[0], c[1]];
  return null;
}

/** Index of the first amount that cannot be paid from these notes, walking the list in order. */
export function firstUnpayable(notes: readonly bigint[], amounts: readonly bigint[]): number | null {
  const pool = notes.filter((n) => n > 0n);
  for (let i = 0; i < amounts.length; i++) {
    const sel = cover(pool, amounts[i]);
    if (!sel) return i;
    for (const s of sel) {
      const at = pool.findIndex((n) => n === s);
      if (at >= 0) pool.splice(at, 1);
    }
    const change = sel.reduce((a, b) => a + b, 0n) - amounts[i];
    if (change > 0n) pool.push(change);
  }
  return null;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function normalizeSchedule(raw: unknown): PayrollSchedule | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<PayrollSchedule>;
  if (s.every !== "week" && s.every !== "two-weeks" && s.every !== "month" && s.every !== "once") return null;
  const weekday = Number(s.weekday);
  const monthDay = Number(s.monthDay);
  return {
    every: s.every,
    weekday: Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? weekday : 1,
    monthDay: Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 28 ? monthDay : 1,
    onceOn: typeof s.onceOn === "string" && YMD.test(s.onceOn) ? s.onceOn : "",
    endOn: typeof s.endOn === "string" && YMD.test(s.endOn) ? s.endOn : "",
    cap: typeof s.cap === "string" ? s.cap.slice(0, 40) : "",
    settledOn: typeof s.settledOn === "string" && YMD.test(s.settledOn) ? s.settledOn : "",
  };
}

export function localYmd(d = new Date()): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function shiftDays(ymd: string, n: number): string {
  const [y, m, day] = ymd.split("-").map(Number);
  const d = new Date(y, (m ?? 1) - 1, day);
  d.setDate(d.getDate() + n);
  return localYmd(d);
}

/** The payday to mark done when the user pays or skips. Null when nothing is due. */
export function duePayday(s: PayrollSchedule, today = new Date()): string | null {
  const t = localYmd(today);
  if (s.every === "once") {
    if (!s.onceOn || (s.endOn && s.onceOn > s.endOn)) return null;
    if (s.settledOn && s.settledOn >= s.onceOn) return null;
    return t >= s.onceOn ? s.onceOn : null;
  }
  if (s.every === "month") {
    const y = today.getFullYear();
    const m = today.getMonth();
    const thisOne = localYmd(new Date(y, m, s.monthDay));
    if (today.getDate() >= s.monthDay) {
      if (s.endOn && thisOne > s.endOn) return null;
      return !s.settledOn || s.settledOn < thisOne ? thisOne : null;
    }
    if (!s.settledOn) return null;
    const prev = localYmd(new Date(y, m - 1, s.monthDay));
    if (s.endOn && prev > s.endOn) return null;
    return s.settledOn < prev ? prev : null;
  }
  const delta = (today.getDay() - s.weekday + 7) % 7;
  const occurrence = shiftDays(t, -delta);
  if (s.endOn && occurrence > s.endOn) return null;
  if (s.every === "week") return !s.settledOn || s.settledOn < occurrence ? occurrence : null;
  if (!s.settledOn) return delta === 0 ? occurrence : null;
  const next = shiftDays(s.settledOn, 14);
  if (s.endOn && next > s.endOn) return null;
  return t >= next ? next : null;
}

export function paydayText(s: PayrollSchedule, today = new Date()): string {
  const due = duePayday(s, today);
  if (due) return "Payday. Nothing is sent until you pay the list.";
  const t = localYmd(today);
  if (s.every === "once") {
    if (!s.onceOn) return "Pick a date.";
    if (s.settledOn && s.settledOn >= s.onceOn) return "This one-time payday is done.";
    return `Next payday ${s.onceOn}.`;
  }
  if (s.endOn && t > s.endOn) return "This schedule has ended.";
  if (s.every === "month") {
    const y = today.getFullYear();
    const m = today.getMonth();
    const thisOne = localYmd(new Date(y, m, s.monthDay));
    const next = today.getDate() >= s.monthDay ? localYmd(new Date(y, m + 1, s.monthDay)) : thisOne;
    return `Next payday ${next}.`;
  }
  if (s.every === "two-weeks" && s.settledOn) return `Next payday ${shiftDays(s.settledOn, 14)}.`;
  const ahead = (s.weekday - today.getDay() + 7) % 7;
  const next = shiftDays(t, ahead === 0 ? 7 : ahead);
  return `Next payday ${next}, ${WEEKDAYS[s.weekday]}.`;
}

/** Null when the cap is unset or the list fits. A bad cap is itself a block. */
export function capBlock(cap: string, sum: bigint, decimals: number): string | null {
  if (!cap.trim()) return null;
  const max = parseAmount(cap, decimals);
  if (max === null) return "The payday cap needs an amount above zero, like 1500.";
  if (sum > max) return `This list is over the cap of ${cap.trim()}. Pay stays off, so a typo cannot send it.`;
  return null;
}

export interface EditorLine {
  name: string;
  address: string;
  amount: string;
}

const BLANK_LINE: EditorLine = { name: "", address: "", amount: "" };

/** Rows for the on-screen table. Does not invent names. An empty file is one blank row. */
export function editorLines(text: string): EditorLine[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const body: string[][] = [];
  for (const rawLine of lines) {
    const raw = rawLine.trim();
    if (!raw || raw.startsWith("#")) continue;
    body.push(csvCells(raw));
  }
  if (!body.length) return [{ ...BLANK_LINE }];

  let start = 0;
  let nameAt = 0;
  let addrAt = 1;
  let amtAt = 2;
  let headed = false;
  if (isHeader(body[0])) {
    headed = true;
    start = 1;
    nameAt = headerIndex(body[0], NAME);
    addrAt = headerIndex(body[0], ADDR);
    const amt = headerIndex(body[0], AMT);
    amtAt = amt >= 0 ? amt : body[0].length - 1;
  }

  const rows: EditorLine[] = [];
  for (let i = start; i < body.length; i++) {
    const cells = body[i];
    let name = "";
    let address = "";
    let amount = "";
    if (headed) {
      name = nameAt >= 0 ? (cells[nameAt] ?? "") : "";
      address = addrAt >= 0 ? (cells[addrAt] ?? "") : "";
      amount = cells[amtAt] ?? "";
    } else if (cells.length >= 3) {
      name = cells[0] ?? "";
      address = cells[1] ?? "";
      amount = cells[cells.length - 1] ?? "";
    } else if (cells.length === 2) {
      amount = cells[1] ?? "";
      if ((cells[0] ?? "").startsWith("batin1")) address = cells[0] ?? "";
      else name = cells[0] ?? "";
    } else {
      amount = cells[0] ?? "";
    }
    rows.push({ name: name.trim(), address: address.trim(), amount: amount.trim() });
  }
  return rows.length ? rows : [{ ...BLANK_LINE }];
}

/** Canonical list for storage. Blank rows are left out so the table can keep a spare line. */
export function linesToCsv(rows: readonly EditorLine[]): string {
  const kept = rows.filter((r) => r.name.trim() || r.address.trim() || r.amount.trim());
  if (!kept.length) return "";
  const lines = ["name,address,amount"];
  for (const r of kept) lines.push([r.name.trim(), r.address.trim(), r.amount.trim()].map(csvEscape).join(","));
  return lines.join("\n") + "\n";
}

function csvEscape(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function resultsCsv(run: PayrollRun): string {
  const lines = ["name,address,amount,status,tx,link"];
  for (const l of run.lines) {
    lines.push([l.name, l.address, l.amount, l.status, l.hash ?? "", l.url ?? ""].map(csvEscape).join(","));
  }
  return lines.join("\n") + "\n";
}

export function runTotal(lines: readonly { base: string; status: LineStatus }[]): { paid: bigint; count: number } {
  let paid = 0n;
  let count = 0;
  for (const l of lines) {
    if (l.status === "paid" || l.status === "link") { paid += BigInt(l.base); count++; }
  }
  return { paid, count };
}

let running = false;
let cursor = -1;
let liveId: string | null = null;
let stop = false;
const listeners = new Set<() => void>();

function emit() { for (const l of listeners) l(); }

export function payrollRunning() { return running; }
export function payrollCursor() { return cursor; }
export function payrollLiveId() { return liveId; }
export function requestPayrollStop() { stop = true; emit(); }
export function payrollStopRequested() { return stop; }

export function setPayrollRun(id: string | null, at: number, resetStop = false) {
  liveId = id;
  cursor = at;
  running = id !== null;
  if (resetStop) stop = false;
  emit();
}

export function onPayrollRunning(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
