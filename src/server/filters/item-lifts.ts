/**
 * Per-item lifts (issue 598): one item of a filter rule lifted for one group, for a while. FamilyFi takes
 * the item out of that group's part of the rule before planning, so a plugin never sees a lift, only
 * a rule with one item fewer for one group. Every other group, and every other item, plans as before.
 * Pure: the same rules and lifts give the same result.
 */

import { liftableItems } from "@/lib/filter-rules";
import type { PlanRule } from "../unifi/plan-rules";
import type { FilterEntry } from "./plugin";

/** One item of a rule lifted for one group until `until` (null: until ended). */
export type ItemLift = { ruleId: string; groupId: string; itemKey: string; until: Date | null };

/** The lifts in force at `now`: one whose time is up lifts nothing, whether or not the sync pass has ended it yet. */
export function liftsInForce<T extends ItemLift>(lifts: readonly T[], now: Date): T[] {
  return lifts.filter((lift) => lift.until === null || lift.until.getTime() > now.getTime());
}

/**
 * The standard's form, on filter entries: each lifted item taken out of its rule's entry for its
 * group alone. A website is `site:<domain>`, taken out of the entry's `sites.deny`. Overlapping lifts of one item resolve to one: the item is out while any is in force.
 */
export function subtractEntryLifts(entries: readonly FilterEntry[], lifts: readonly ItemLift[], now: Date): FilterEntry[] {
  const active = liftsInForce(lifts, now);
  return entries.map((entry) => {
    const lifted = new Set(active.filter((lift) => lift.ruleId === entry.ruleId && lift.groupId === entry.group.id).map((lift) => lift.itemKey));
    if (lifted.size === 0) return entry;
    const sites = entry.what.sites && {
      deny: entry.what.sites.deny.filter((domain) => !lifted.has(`site:${domain}`)),
      allow: entry.what.sites.allow,
    };
    return { ...entry, what: { picks: entry.what.picks.filter((pick) => !lifted.has(pick)), ...(sites ? { sites } : {}) } };
  });
}

/**
 * The rules to plan with lifted items taken out: a filter rule with a lift for a group is planned for
 * that group alone with what is left, and for its other groups as saved. Policies are keyed by rule
 * and group, so each group keeps its own objects. Only group-scoped filter rules take item lifts.
 */
export function subtractItemLifts<T extends PlanRule>(rules: readonly T[], allLifts: readonly ItemLift[], now: Date): T[] {
  const lifts = liftsInForce(allLifts, now);
  return rules.flatMap((rule) => {
    if (rule.kind !== "filter" || rule.scope !== "group" || rule.system) return [rule];
    const saved = { picks: [...(rule.picks ?? [])], sitesDeny: [...(rule.sitesDeny ?? [])] };
    const items = new Set(liftableItems(saved));
    const byGroup = new Map<string, Set<string>>();
    for (const lift of lifts) {
      if (lift.ruleId !== rule.id || !rule.groupIds.includes(lift.groupId) || !items.has(lift.itemKey)) continue;
      byGroup.set(lift.groupId, (byGroup.get(lift.groupId) ?? new Set()).add(lift.itemKey));
    }
    if (byGroup.size === 0) return [rule];
    const rest = rule.groupIds.filter((id) => !byGroup.has(id));
    const split = [...byGroup].sort(([a], [b]) => a.localeCompare(b)).map(([groupId, lifted]) => ({
      ...rule,
      groupIds: [groupId],
      picks: saved.picks.filter((pick) => !lifted.has(pick)),
      sitesDeny: saved.sitesDeny.filter((domain) => !lifted.has(`site:${domain}`)),
      savedItems: saved,
    }));
    return [...(rest.length ? [{ ...rule, groupIds: rest }] : []), ...split];
  });
}
