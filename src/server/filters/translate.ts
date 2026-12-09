/**
 * What FamilyFi does to each filter entry before a plugin's `plan()` (the standard's translation
 * table), plus `requires` resolution. Pure: the same entries, capabilities, catalog and moment give
 * the same result.
 *
 * | FamilyFi wants | Service can hold it | Service can't                                      |
 * | A window       | Passed through      | `schedule: always`, `state` flipped at each edge   |
 * | Off            | Passed through      | Entry left out; the object is removed, recreated   |
 */

import type { Reason } from "./plugin";

export {
  EDGE_GRACE_MS,
  edgeSchedule,
  entryItems,
  resolveRequires,
  translateEntries,
  windowActive,
  windowEdges,
  type AddedPick,
  type Translation,
} from "../entries/schedule";

/**
 * The reason a plugin receives. FamilyFi's full line (with names) stays in rule activity and the
 * sync log; the service gets the rule, the item and a change id only. Built from ids, so a person's
 * name has no way in.
 */
export function serviceReason(change: { code: Reason["code"]; ruleId: string; itemKey?: string; changeId: string }): Reason {
  const serviceText = `FamilyFi rule ${change.ruleId}${change.itemKey ? `, item ${change.itemKey}` : ""}`;
  return { code: change.code, serviceText, changeId: change.changeId };
}

/** Owned fields compared as values: key order and list order don't matter. */
export function normalised(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(normalised);
    return items.every((item) => typeof item !== "object") ? [...items].sort() : items;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalised((value as Record<string, unknown>)[key])]));
  }
  return value;
}
