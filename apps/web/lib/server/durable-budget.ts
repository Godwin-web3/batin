import "server-only";
// CAS-backed durable sponsor budgets over solver-state (signed docs).
// Fail closed: when the state store is not configured, sponsored sends
// that require a durable budget are refused rather than falling back
// to per-instance counters that reset on cold start.
import { mutateState, solverStateConfigured } from "./solver-state.ts";
import {
  emptyBudgetDoc, reserveBudget, releaseBudget,
  type BudgetDoc, type BudgetRequest,
} from "./durable-budget-core.ts";

export type { BudgetRequest };

const STATE_NAME = "sponsor-budgets";

export async function reserveDurableBudget(requests: BudgetRequest[]): Promise<boolean> {
  if (!solverStateConfigured()) return false;
  let ok = false;
  await mutateState<BudgetDoc>(STATE_NAME, emptyBudgetDoc, (doc) => {
    const next = reserveBudget(doc, requests);
    ok = next !== null;
    return next;
  });
  return ok;
}

export async function releaseDurableBudget(requests: BudgetRequest[]): Promise<void> {
  if (!solverStateConfigured()) return;
  await mutateState<BudgetDoc>(STATE_NAME, emptyBudgetDoc, (doc) =>
    releaseBudget(doc, requests)).catch(() => {});
}
