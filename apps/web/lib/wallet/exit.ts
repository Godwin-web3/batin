// Emergency-exit rules, shared by the exit screen and the engine so the
// words and the routing can never drift apart.
//
// What "emergency exit" means per pool generation:
// - 12-input pools (variableOutputs): an exact exit inserts no leaves and
//   is submitted to the pool's emergencyExit(). It works even if the tree
//   is completely full. The SDK routes exact unshields there automatically
//   (planUnshield kind "exit"); planExit sweeps up to two notes whole.
// - Legacy 11-input pools (every pool deployed today): there is no
//   emergencyExit() function. The exit that exists is a plain unshield
//   submitted by the user themselves (fee 0, no relayer), which needs no
//   ASP, no solver and no relayer — only the chain RPC and a little native
//   gas on the user's own backup address. The screen says exactly this;
//   it never labels a legacy transact() as emergencyExit().
//
// Either way the proof is made on-device and binds recipient + amount, the
// withdrawal itself is public, and one exit spends at most two notes.

/** Pool function an exit of this shape must be submitted to. */
export function exitRoute(variableOutputs: boolean, exact: boolean): "emergencyExit" | "transact" {
  return variableOutputs && exact ? "emergencyExit" : "transact";
}

/** The $1 drill: the smallest honest end-to-end exit test (USDC, 6dp). */
export const DRILL_USDC = 1_000_000n;

/**
 * Amount one exit will move. `requested === null` means "exit as much as
 * one exit can": the two largest notes whole (a sweep, no change note).
 * A requested amount equal to that sweep is also exact.
 */
export function exitAmount(requested: bigint | null, maxSpendable: bigint): bigint {
  return requested ?? maxSpendable;
}

export function isExactExit(requested: bigint | null, maxSpendable: bigint): boolean {
  return requested === null || requested === maxSpendable;
}

export type ExitCheck =
  | { ok: true }
  | { ok: false; kind: "empty" | "over" | "split" | "zero"; message: string };

/** Fee is always 0 on this path (you pay chain gas yourself), so the whole
 *  amount lands. Checks mirror checkWithdrawAmount with fee 0. */
export function checkExitAmount(opts: {
  amount: bigint;
  balance: bigint;
  maxSpendable: bigint;
  notes: number;
  symbol: string;
  chainName: string;
  fmt: (v: bigint) => string;
}): ExitCheck {
  const { amount, balance, maxSpendable, notes, symbol, chainName, fmt } = opts;
  if (balance === 0n) {
    return { ok: false, kind: "empty", message: `No private ${chainName} ${symbol} to exit yet. Money still waiting for approval can't exit — it isn't in the pool yet. Refund it from Activity instead.` };
  }
  if (amount <= 0n) {
    return { ok: false, kind: "zero", message: "Enter an amount above zero, or use Exit max." };
  }
  if (amount > balance) {
    return { ok: false, kind: "over", message: `You can exit up to ${fmt(balance)} ${symbol}. Your private ${chainName} balance is ${fmt(balance)} ${symbol}.` };
  }
  if (amount > maxSpendable) {
    return {
      ok: false, kind: "split",
      message: `This amount is split across ${notes} notes. One exit can spend two, so the most one exit can move is ${fmt(maxSpendable)} ${symbol}. Exit that, then exit again — combining first would need the relayer this path exists to avoid.`,
    };
  }
  return { ok: true };
}

/** What stays private after this exit, and whether another exit is needed. */
export function exitRemainder(balance: bigint, amount: bigint): { left: bigint; repeat: boolean } {
  const left = balance > amount ? balance - amount : 0n;
  return { left, repeat: left > 0n };
}
