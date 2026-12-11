/** The rules FamilyFi hands the filter plugin, built from stored filter rules and the devices. */
import type { AssignmentState } from "@prisma/client";
import { FAMILYFI_POLICY_PREFIX, ruleBaseName } from "@/lib/policy-names";
import { FILTER_OFFER, filterCheck } from "./active";
import type { FilterItem, FilterValue, PluginValue, Rule as PluginRule, RulePolicyProblem, RuleSchedule } from "./plugin";

/** A stored filter rule, as sync reads it. */
export type StoredFilterRule = {
  id: string; name: string; useGeneratedName: boolean; enabled: boolean;
  /** A pause or allowance is lifting the rule for every group. */
  paused: boolean;
  groupIds: string[];
  /** Groups the rule is lifted for alone. */
  liftedGroupIds: string[];
  mode: "always" | "scheduled";
  windows: { position: number; days: number[]; start: string; end: string }[];
  /** The stored rows, by item id. For a draft that isn't saved, a row is null. */
  rows: Record<string, PluginValue<FilterValue> | null>;
  /** The selections, by item id: the rows' values, or a draft's. */
  values: Record<string, FilterValue>;
};
export type FilterDevice = { mac: string | null; assignment: AssignmentState; groupId: string | null; inScope?: boolean };

const isOn = (value: FilterValue | undefined) => value === true || (Array.isArray(value) && value.length > 0);

/** The offer's items that are on, by id, each carrying its value and its stored row. */
function ruleValues(values: Record<string, FilterValue>, rows: Record<string, PluginValue<FilterValue> | null>): Record<string, FilterItem> {
  const effective = effectiveValues(values);
  const offered = new Map(FILTER_OFFER.items.map((item) => [item.id, item]));
  return Object.fromEntries(
    Object.entries(effective)
      .filter(([, value]) => isOn(value))
      .map(([id, value]): [string, FilterItem] => {
        // A value for an item the offer doesn't have is passed on, so the offer's check refuses it.
        const item = offered.get(id) ?? { id, name: id, section: "more", type: Array.isArray(value) ? "enter" : "switch", defaultValue: false, value, pluginValue: null };
        return [id, { ...item, value, pluginValue: rows[id] ?? null }];
      }),
  );
}

/** The rules the plugin should hold: one per stored filter rule. */
export function pluginRules(input: { rules: StoredFilterRule[]; devices: FilterDevice[]; familyfiMac?: string | null }): PluginRule[] {
  return input.rules.map((rule) => {
    const lifted = new Set(rule.liftedGroupIds);
    const counts = (device: FilterDevice) =>
      device.assignment === "assigned" && device.mac !== null && device.mac !== input.familyfiMac && device.inScope !== false;
    const hasDevice = (ids: string[]) =>
      input.devices.some((device) => counts(device) && device.groupId !== null && ids.includes(device.groupId));
    const unlifted = rule.groupIds.filter((id) => !lifted.has(id));
    // A lift that leaves no device to filter switches the rule off and keeps its policy, as a
    // lift for every group does: the policy still covers the groups, and comes back on unchanged.
    const live = unlifted.length > 0 && lifted.size > 0 && !hasDevice(unlifted) && hasDevice(rule.groupIds) ? [] : unlifted;
    const groupIds = live.length > 0 ? live : [...rule.groupIds];
    const base = ruleBaseName(rule);
    const name = base.startsWith(FAMILYFI_POLICY_PREFIX) ? base.slice(FAMILYFI_POLICY_PREFIX.length) : base;
    const schedule: RuleSchedule[] =
      rule.mode === "always"
        ? [{ mode: "always" }]
        : [...rule.windows]
            .sort((a, b) => a.position - b.position)
            .map((window) => ({ mode: "weekly", days: window.days, time: { start: window.start, end: window.end } }));
    const groups = new Set(groupIds);
    return {
      key: "rule:" + rule.id,
      ruleId: rule.id,
      name,
      enabled: rule.enabled && !rule.paused && live.length > 0,
      impact: { mode: "groups", groupIds },
      schedule,
      values: ruleValues(rule.values, rule.rows),
      devicesImpacted: async () =>
        input.devices
          .filter((device) => counts(device) && device.groupId !== null && groups.has(device.groupId))
          .map((device) => device.mac!)
          .sort(),
    };
  });
}

/** An item's value for a rule: the stored one, or the item's default. */
export function effectiveValues(stored: Record<string, FilterValue>): Record<string, FilterValue> {
  return { ...Object.fromEntries(FILTER_OFFER.items.map((item) => [item.id, item.defaultValue])), ...stored };
}

/** The problems with what a rule asks for, whoever it applies to. */
export function ruleProblems(values: Record<string, FilterValue>): RulePolicyProblem[] {
  return filterCheck({
    key: "check",
    ruleId: "check",
    name: "check",
    enabled: true,
    impact: { mode: "groups", groupIds: ["check"] },
    schedule: [{ mode: "always" }],
    values: ruleValues(values, {}),
    devicesImpacted: async () => [],
  });
}
