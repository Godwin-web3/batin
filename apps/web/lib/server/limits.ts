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
  archive: new RateLimiter(60, 3_600_000), // 6 chains x retries per app open; extend is deduped + early-returns when fresh
  backupRead: new RateLimiter(60, 3_600_000),
  backupWrite: new RateLimiter(20, 3_600_000),
  activityRead: new RateLimiter(240, 3_600_000),
  activityWrite: new RateLimiter(240, 3_600_000),
  // Solver proxy: quotes/relays/approvals per client. The solver's own
  // bucket is shared by every proxied user, so the per-client gate lives here.
  solverProxy: new RateLimiter(60, 60_000),
  budget: new DailyBudget(),
  inFlight: new Set<bigint>(),
  stats: { submitted: 0, refused: 0, approved: 0, startedAt: new Date().toISOString() },
});

export function clientKey(req: Request): string {
  // x-real-ip is set by the platform (Vercel) and cannot be spoofed by the
  // client. In x-forwarded-for the client can prepend fake hops; only the
  // LAST entry is the hop our platform actually saw. Taking the first entry
  // (the old code) let anyone mint a fresh rate-limit bucket per request.
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xf = req.headers.get("x-forwarded-for");
  if (xf) return xf.split(",").pop()!.trim() || "unknown";
  return "unknown";
}
