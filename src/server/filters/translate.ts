/**
 * What FamilyFi does to each filter entry before a plugin's `plan()` (the standard's translation
 * table), plus `requires` resolution. Pure: the same entries, capabilities, catalog and moment give
 * the same result.
 *
 * | FamilyFi wants | Service can hold it | Service can't                                      |
 * | A window       | Passed through      | `schedule: always`, `state` flipped at each edge   |
 * | Off            | Passed through      | Entry left out; the object is removed, recreated   |
 */

import { zonedParts } from "@/lib/clock";
import { parseHm } from "@/lib/schedule";
import type { Capabilities, CatalogItem, FilterEntry, FilterSchedule, Reason } from "./plugin";

/** A pick FamilyFi added because another pick in the entry declares it `requires` it. */
export type AddedPick = { entryKey: string; pick: string; for: string; why: string };

export type Translation = { entries: FilterEntry[]; added: AddedPick[] };

function minutes(value: string): number {
  const { hour, minute } = parseHm(value);
  return hour * 60 + minute;
}

/**
 * Whether a window is in force at `at`, in its own time zone. An end at or before the start runs
 * overnight: the part after midnight belongs to the day it started on.
 */
export function windowActive(schedule: Extract<FilterSchedule, { kind: "window" }>, at: Date): boolean {
  const local = zonedParts(at, schedule.timezone);
  const now = local.hour * 60 + local.minute;
  const start = minutes(schedule.start);
  const end = minutes(schedule.end);
  if (start < end) return schedule.days.includes(local.weekday) && now >= start && now < end;
  const yesterday = (local.weekday + 6) % 7;
  return (schedule.days.includes(local.weekday) && now >= start) || (schedule.days.includes(yesterday) && now < end);
}

/** The catalog keys an entry asks for: its picks, plus `sites.deny` and `sites.allow` when it has sites. */
export function entryItems(entry: FilterEntry): string[] {
  const items = [...entry.what.picks];
  if (entry.what.sites?.deny.length) items.push("sites.deny");
  if (entry.what.sites?.allow.length) items.push("sites.allow");
  return items;
}

/** Adds each unmet `requires` default to the entry's picks, recording why. */
export function resolveRequires(entry: FilterEntry, catalog: readonly CatalogItem[]): { entry: FilterEntry; added: AddedPick[] } {
  const byKey = new Map(catalog.map((item) => [item.key, item]));
  const picks = [...entry.what.picks];
  const added: AddedPick[] = [];
  for (const key of entryItems(entry)) {
    const requires = byKey.get(key)?.requires;
    if (!requires || requires.anyOf.some((option) => picks.includes(option))) continue;
    picks.push(requires.default);
    added.push({ entryKey: entry.key, pick: requires.default, for: key, why: requires.why });
  }
  return added.length ? { entry: { ...entry, what: { ...entry.what, picks } }, added } : { entry, added };
}

/** Applies the translation table and `requires` to every entry, for a plugin with these capabilities, at `now`. */
export function translateEntries(
  entries: readonly FilterEntry[],
  capabilities: Pick<Capabilities, "policy">,
  catalog: readonly CatalogItem[],
  now: Date,
): Translation {
  const out: FilterEntry[] = [];
  const added: AddedPick[] = [];
  for (const original of entries) {
    let entry = original;
    if (entry.schedule.kind === "window" && !capabilities.policy.schedule) {
      const inside = windowActive(entry.schedule, now);
      entry = { ...entry, schedule: { kind: "always" }, state: entry.state === "on" && inside ? "on" : "off" };
    }
    if (entry.state === "off" && !capabilities.policy.state) continue;
    const resolved = resolveRequires(entry, catalog);
    out.push(resolved.entry);
    added.push(...resolved.added);
  }
  return { entries: out, added };
}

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
