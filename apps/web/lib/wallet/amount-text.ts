/**
 * The one reader for amounts people type or paste. It never guesses: "1,25"
 * is refused, never turned into 125, and "-1" is refused, never turned into 1.
 * What it accepts:
 *   - digits with at most one dot: "1250", "12.50", ".5"
 *   - commas only as thousands groups of three: "1,250", "12,500.75"
 * Everything else comes back as one short sentence to show under the field.
 * Pure, with no imports, so every amount field and the payroll file share it.
 */

export type AmountRead = { ok: true; units: bigint; text: string } | { ok: false; error: string };

const GROUPED = /^\d{1,3}(,\d{3})+(\.\d*)?$/;
const PLAIN = /^(\d+\.?\d*|\.\d+)$/;

/**
 * Reads `input` as an amount with `decimals` places. `symbol` names the asset
 * in the message about too many decimals. Zero is refused: no screen pays zero.
 */
export function readAmount(input: string, decimals: number, symbol = "This asset"): AmountRead {
  const s = input.trim();
  if (!s || s === ".") return { ok: false, error: "Enter an amount, like 12.50." };
  if (/[-−–]/.test(s)) return { ok: false, error: "Amounts can't be negative." };
  if (/[^\d.,]/.test(s)) return { ok: false, error: "Use numbers only, like 12.50." };
  let t = s;
  if (t.includes(",")) {
    if (!GROUPED.test(t)) return { ok: false, error: "Use a dot for decimals, like 1.25." };
    t = t.replace(/,/g, "");
  }
  if ((t.match(/\./g) ?? []).length > 1) return { ok: false, error: "Use one dot for decimals, like 12.50." };
  if (!PLAIN.test(t)) return { ok: false, error: "Use numbers only, like 12.50." };
  if (t.endsWith(".")) t = t.slice(0, -1);
  const [i, f = ""] = t.split(".");
  if (f.length > decimals) {
    return { ok: false, error: decimals === 0 ? `${symbol} takes whole numbers only.` : `${symbol} has ${decimals} decimal places at most.` };
  }
  const units = BigInt(i || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (units <= 0n) return { ok: false, error: "Enter an amount above zero." };
  return { ok: true, units, text: t };
}
