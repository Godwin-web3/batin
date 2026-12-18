// Withdrawal amount checks, shared by every chain's withdraw form so the
// rules (and the plain words for them) are identical everywhere.
// A withdrawal spends at most two notes; `maxSpendable` is the two largest.
export type WithdrawCheck =
  | { ok: true }
  | { ok: false; kind: "empty" | "fee" | "split" | "over"; message: string };

export function checkWithdrawAmount(opts: {
  amount: bigint;
  fee: bigint;
  balance: bigint;
  maxSpendable: bigint;
  notes: number;
  symbol: string;
  chainName: string;
  fmt: (v: bigint) => string;
}): WithdrawCheck {
  const { amount, fee, balance, maxSpendable, notes, symbol, chainName, fmt } = opts;
  const need = amount + fee;
  if (balance === 0n) {
    return { ok: false, kind: "empty", message: `No private ${chainName} ${symbol} to withdraw yet.` };
  }
  if (need > balance) {
    const maxOut = balance > fee ? balance - fee : 0n;
    if (maxOut === 0n) {
      return { ok: false, kind: "fee", message: `Not enough ${symbol} to cover the ${fmt(fee)} ${symbol} relayer fee.` };
    }
    return { ok: false, kind: "over", message: `You can withdraw up to ${fmt(maxOut)} ${symbol} (after the fee). Your private ${chainName} balance is ${fmt(balance)} ${symbol}.` };
  }
  if (need > maxSpendable) {
    return {
      ok: false, kind: "split",
      message: `This amount is split across ${notes} notes. One withdrawal can spend two. Combine the largest two, then withdraw again.`,
    };
  }
  return { ok: true };
}

/** Largest amount that can leave in one withdrawal, after the fee. */
export function maxWithdrawable(maxSpendable: bigint, fee: bigint): bigint {
  return maxSpendable > fee ? maxSpendable - fee : 0n;
}
