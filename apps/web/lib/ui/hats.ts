// Personal | Business: which screens belong to which hat, and where switching takes you.
// Pure, so the rules are tested apart from the screens.

export type Hat = "personal" | "business";

/** The top-level screens of each hat: the tabs, and where a switch can land. */
export const TOP_OF: Record<Hat, readonly string[]> = {
  personal: ["home", "pay", "receive", "activity"],
  business: ["pos", "merchant", "checkout", "payroll"],
};

const PERSONAL_ONLY = ["home", "pay", "receive", "request", "activity", "send", "withdraw", "exit", "add", "chain", "cash", "split"];

/** The hat a screen belongs to. Shared screens (settings, help, name and phone) keep the hat you had on. */
export function hatOf(view: string): Hat | null {
  if (TOP_OF.business.includes(view)) return "business";
  if (PERSONAL_ONLY.includes(view)) return "personal";
  return null;
}

/** Where switching to `hat` lands: the last top-level screen you had open in it, or its first tab. */
export function landingFor(hat: Hat, last: string | null): string {
  return last && TOP_OF[hat].includes(last) ? last : TOP_OF[hat][0];
}
