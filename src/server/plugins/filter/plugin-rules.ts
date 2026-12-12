/** The rules FamilyFi hands the filter plugin, built from stored filter rules and the devices. */
import type { AssignmentState } from "@prisma/client";
import { BLOCKED_WEBSITES, dpiItemId, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { FAMILYFI_POLICY_PREFIX, ruleBaseName, rulePolicyTails } from "@/lib/policy-names";
import { FILTER_OFFER, filterCheck, filterItem } from "./active";
import type { FilterItem, FilterValue, PluginValue, Rule as PluginRule, RulePolicyProblem, RuleSchedule } from "./plugin";

/** A stored filter rule, as sync reads it. */
export type StoredFilterRule = {
  id: string; name: string; useGeneratedName: boolean; enabled: boolean;
  /** A pause or allowance is lifting the rule for every group. */
  paused: boolean;
  scope: "group" | "network";
  groupIds: string[];
  networkIds: string[];
  /** Groups the rule is lifted for alone. */
  liftedGroupIds: string[];
  mode: "always" | "scheduled";
  windows: { id: string; position: number; name: string; days: number[]; start: string; end: string }[];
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
        const item = offered.get(id) ?? filterItem(id) ?? { id, name: id, section: "more", type: Array.isArray(value) ? "enter" : "switch", defaultValue: false, value, pluginValue: null };
        return [id, { ...item, value, pluginValue: rows[id] ?? null }];
      }),
  );
}

/** A firewall item is a gateway category, a gateway app or the website list, unless the rule puts
 *  its websites in the content filter. The rest is content filtering. */
const isFirewallItem = (id: string, websitesInContent: boolean) => (id === BLOCKED_WEBSITES && !websitesInContent) || dpiItemId(id) !== null;

/**
 * The filters the plugin should hold. A stored rule gives one content filter when basic filtering,
 * Block ads, Safe Search or content-filtered websites are on, and one firewall filter per window
 * when a category, an app or another website is.
 */
export function pluginRules(input: { rules: StoredFilterRule[]; devices: FilterDevice[]; familyfiMac?: string | null }): PluginRule[] {
  return input.rules.flatMap((rule) => {
    const lifted = new Set(rule.liftedGroupIds);
    const counts = (device: FilterDevice) =>
      device.assignment === "assigned" && device.mac !== null && device.mac !== input.familyfiMac && device.inScope !== false;
    const hasDevice = (ids: string[]) =>
      input.devices.some((device) => counts(device) && device.groupId !== null && ids.includes(device.groupId));
    const macsOf = (ids: Set<string>) => async () =>
      input.devices
        .filter((device) => counts(device) && device.groupId !== null && ids.has(device.groupId))
        .map((device) => device.mac!)
        .sort();
    const unlifted = rule.groupIds.filter((id) => !lifted.has(id));
    const all = ruleValues(rule.values, rule.rows);
    // The content filtering switch only says where the websites go: with none, it is left out.
    const { [WEBSITES_CONTENT_FILTER]: websitesSwitch, ...values } = all;
    const websitesInContent = websitesSwitch !== undefined && values[BLOCKED_WEBSITES] !== undefined;
    if (websitesInContent) values[WEBSITES_CONTENT_FILTER] = websitesSwitch;
    const only = (firewall: boolean) => Object.fromEntries(Object.entries(values).filter(([id]) => isFirewallItem(id, websitesInContent) === firewall));
    const filters: PluginRule[] = [];

    const content = only(false);
    // A rule with nothing on still goes to the plugin, which refuses it.
    if (Object.keys(content).length > 0 || Object.keys(values).length === 0) {
      // A lift that leaves no device to filter switches the rule off and keeps its policy, as a
      // lift for every group does: the policy still covers the groups, and comes back on unchanged.
      const live = unlifted.length > 0 && lifted.size > 0 && !hasDevice(unlifted) && hasDevice(rule.groupIds) ? [] : unlifted;
      const groupIds = live.length > 0 ? live : [...rule.groupIds];
      const base = ruleBaseName(rule);
      const schedule: RuleSchedule[] =
        rule.mode === "always"
          ? [{ mode: "always" }]
          : [...rule.windows]
              .sort((a, b) => a.position - b.position)
              .map((window) => ({ mode: "weekly", days: window.days, time: { start: window.start, end: window.end } }));
      filters.push({
        key: "rule:" + rule.id,
        ruleId: rule.id,
        name: base.startsWith(FAMILYFI_POLICY_PREFIX) ? base.slice(FAMILYFI_POLICY_PREFIX.length) : base,
        enabled: rule.enabled && !rule.paused && (rule.scope === "network" || live.length > 0),
        impact: rule.scope === "network" ? { mode: "networks", networkIds: [...rule.networkIds] } : { mode: "groups", groupIds },
        schedule,
        values: content,
        devicesImpacted: rule.scope === "network" ? async () => [] : macsOf(new Set(groupIds)),
      });
    }

    const firewall = only(true);
    if (Object.keys(firewall).length > 0) {
      const windows = rule.mode === "always" ? [] : [...rule.windows].sort((a, b) => a.position - b.position);
      const tails = rulePolicyTails({ ...rule, windows });
      (rule.mode === "always" ? [null] : windows).forEach((window, index) => {
        filters.push({
          key: `rule:${rule.id}:${window ? window.id : "always"}`,
          ruleId: rule.id,
          name: tails[index],
          enabled: rule.enabled && !rule.paused,
          // Every covered group, lifted or not: the plugin reads a lift from the devices.
          impact: rule.scope === "network" ? { mode: "networks", networkIds: [...rule.networkIds] } : { mode: "groups", groupIds: [...rule.groupIds] },
          schedule: [window ? { mode: "weekly", days: window.days, time: { start: window.start, end: window.end } } : { mode: "always" }],
          values: firewall,
          devicesImpacted: rule.scope === "network" ? async () => [] : macsOf(new Set(unlifted)),
        });
      });
    }
    return filters;
  });
}

/** An item's value for a rule: the stored one, or the item's default. */
export function effectiveValues(stored: Record<string, FilterValue>): Record<string, FilterValue> {
  return { ...Object.fromEntries(FILTER_OFFER.items.map((item) => [item.id, item.defaultValue])), ...stored };
}

/** The problems with what a rule asks for, whoever it applies to. */
export function ruleProblems(values: Record<string, FilterValue>, networkIds: string[] | null = null): RulePolicyProblem[] {
  return filterCheck({
    key: "check",
    ruleId: "check",
    name: "check",
    enabled: true,
    impact: networkIds ? { mode: "networks", networkIds } : { mode: "groups", groupIds: ["check"] },
    schedule: [{ mode: "always" }],
    values: ruleValues(values, {}),
    devicesImpacted: async () => [],
  });
}
