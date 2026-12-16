import "server-only";
// Per-instance limits. Vercel may run several instances, so these are soft limits; the hard ceiling is
// the relayer account's testnet balance, which is kept small on purpose.
import { RateLimiter, DailyBudget, DEFAULT_LIMITS } from "../../../../packages/relayer/src/policy.ts";

const g = globalThis as any;
export const limits = (g.__batinLimits ??= {
  sponsored: new RateLimiter(DEFAULT_LIMITS.sponsoredPerClientPerHour, 3_600_000),
  paid: new RateLimiter(DEFAULT_LIMITS.paidPerClientPerHour, 3_600_000),
  asp: new RateLimiter(20, 3_600_000),
  names: new RateLimiter(5, 3_600_000),
  archive: new RateLimiter(6, 3_600_000),
  backupRead: new RateLimiter(60, 3_600_000),
  backupWrite: new RateLimiter(20, 3_600_000),
  activityRead: new RateLimiter(240, 3_600_000),
  activityWrite: new RateLimiter(240, 3_600_000),
  budget: new DailyBudget(),
  inFlight: new Set<bigint>(),
  stats: { submitted: 0, refused: 0, approved: 0, startedAt: new Date().toISOString() },
});

export function clientKey(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  return (xf ? xf.split(",")[0].trim() : req.headers.get("x-real-ip")) || "unknown";
}
