/** The rules FamilyFi hands the filter plugin, built from stored filter rules and the devices. */
import type { AssignmentState } from "@prisma/client";
import { BLOCKED_WEBSITES, dpiItemId, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { FAMILYFI_POLICY_PREFIX, ruleBaseName, rulePolicyTails } from "@/lib/policy-names";
import { filterCheck, filterItem, filterOffer, notOfferedIds, type FilterPluginName } from "./active";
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
  /** Devices the rule is lifted for alone, by MAC address. */
  liftedMacs: string[];
  mode: "always" | "scheduled";
  windows: { id: string; position: number; name: string; days: number[]; start: string; end: string }[];
  /** The stored rows, by item id. For a draft that isn't saved, a row is null. */
  rows: Record<string, PluginValue<FilterValue> | null>;
  /** The selections, by item id: the rows' values, or a draft's. */
  values: Record<string, FilterValue>;
};
export type FilterDevice = { mac: string | null; assignment: AssignmentState; groupId: string | null; inScope?: boolean };

const isOn = (value: FilterValue | undefined) => value === true || (Array.isArray(value) && value.length > 0);

/**
 * The offer's items that are on, by id, each carrying its value and its stored row. A selection
 * another plugin offers and this one doesn't is kept on the rule but left out here, so it is never
 * sent to the gateway.
 */
function ruleValues(values: Record<string, FilterValue>, rows: Record<string, PluginValue<FilterValue> | null>, plugin: FilterPluginName): Record<string, FilterItem> {
  const effective = effectiveValues(values, plugin);
  const offered = new Map(filterOffer(plugin).items.map((item) => [item.id, item]));
  const kept = new Set(notOfferedIds(values, plugin));
  return Object.fromEntries(
    Object.entries(effective)
      .filter(([id, value]) => isOn(value) && !kept.has(id))
      .map(([id, value]): [string, FilterItem] => {
        // A value for an item the offer doesn't have is passed on, so the offer's check refuses it.
        const item = offered.get(id) ?? filterItem(id, plugin) ?? { id, name: id, section: "more", type: Array.isArray(value) ? "enter" : "switch", defaultValue: false, value, pluginValue: null };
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
export function pluginRules(input: { plugin: FilterPluginName; rules: StoredFilterRule[]; devices: FilterDevice[]; familyfiMac?: string | null }): PluginRule[] {
  return input.rules.flatMap((rule) => {
    const lifted = new Set(rule.liftedGroupIds);
    const liftedMacs = new Set(rule.liftedMacs);
    const counts = (device: FilterDevice) =>
      device.assignment === "assigned" && device.mac !== null && device.mac !== input.familyfiMac && device.inScope !== false;
    const macsIn = (ids: string[]) =>
      input.devices
        .filter((device) => counts(device) && device.groupId !== null && ids.includes(device.groupId))
        .map((device) => device.mac!)
        .sort();
    const unlifted = rule.groupIds.filter((id) => !lifted.has(id));
    // The devices the rule filters now: those in a group it isn't lifted for, less those it is lifted for alone.
    const filtered = () => macsIn(unlifted).filter((mac) => !liftedMacs.has(mac));
    const all = ruleValues(rule.values, rule.rows, input.plugin);
    // Every pick it has is one this plugin doesn't offer: it filters nothing until it is changed.
    const onlyKept = Object.keys(all).length === 0 && notOfferedIds(rule.values, input.plugin).some((id) => isOn(rule.values[id]));
    // The content filtering switch only says where the websites go: with none, it is left out.
    const { [WEBSITES_CONTENT_FILTER]: websitesSwitch, ...values } = all;
    const websitesInContent = websitesSwitch !== undefined && values[BLOCKED_WEBSITES] !== undefined;
    if (websitesInContent) values[WEBSITES_CONTENT_FILTER] = websitesSwitch;
    const only = (firewall: boolean) => Object.fromEntries(Object.entries(values).filter(([id]) => isFirewallItem(id, websitesInContent) === firewall));
    const filters: PluginRule[] = [];

    const content = only(false);
    // A rule with nothing on still goes to the plugin, which refuses it.
    if (Object.keys(content).length > 0 || (Object.keys(values).length === 0 && !onlyKept)) {
      // A lift that leaves no device to filter switches the rule off and keeps its policy, as a
      // lift for every group does: the policy still covers the groups, and comes back on unchanged.
      const none = lifted.size + liftedMacs.size > 0 && filtered().length === 0 && macsIn(rule.groupIds).length > 0;
      const live = none ? [] : unlifted;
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
        devicesImpacted: rule.scope === "network" ? async () => [] : async () => (live.length > 0 ? filtered() : macsIn(groupIds)),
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
          devicesImpacted: rule.scope === "network" ? async () => [] : async () => filtered(),
        });
      });
    }
    return filters;
  });
}

/** An item's value for a rule: the stored one, or the item's default. */
export function effectiveValues(stored: Record<string, FilterValue>, plugin: FilterPluginName): Record<string, FilterValue> {
  return { ...Object.fromEntries(filterOffer(plugin).items.map((item) => [item.id, item.defaultValue])), ...stored };
}

/** The problems with what a rule asks for, whoever it applies to. Selections kept but not offered raise none. */
export function ruleProblems(values: Record<string, FilterValue>, plugin: FilterPluginName, networkIds: string[] | null = null): RulePolicyProblem[] {
  const kept = notOfferedIds(values, plugin);
  // A rule whose only picks are kept is saved as it is: it filters nothing until it is changed.
  if (kept.some((id) => isOn(values[id])) && Object.keys(ruleValues(values, {}, plugin)).length === 0) return [];
  return filterCheck({
    key: "check",
    ruleId: "check",
    name: "check",
    enabled: true,
    impact: networkIds ? { mode: "networks", networkIds } : { mode: "groups", groupIds: ["check"] },
    schedule: [{ mode: "always" }],
    values: ruleValues(values, {}, plugin),
    devicesImpacted: async () => [],
  }, plugin);
}
