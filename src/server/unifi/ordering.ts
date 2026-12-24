import type { PolicyOrdering } from "./types";

export function orderedPolicyIds(ordering: PolicyOrdering): string[] {
  return [...ordering.beforeSystemDefined, ...ordering.afterSystemDefined];
}
