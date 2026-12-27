/**
 * The interface every content filtering plugin implements: UniFi, NextDNS, Pi-hole or any other
 * service with an API. Each plugin says what it offers, and FamilyFi hands it the whole set of
 * rules at once, so the plugin lays out its own objects however its service needs. Nothing
 * calls a plugin yet. Every plugin must pass `conformance-cases.ts`.
 *
 * A name that starts with `Rule` is global and generic. A name that starts with `Filter` belongs
 * to the plugin.
 */

import { say, type Message } from "@/i18n/message";

/** Where an item appears in the rule editor. */
export type FilterSection = "parental" | "privacy" | "security" | "apps" | "more";

/** One stored value of a plugin. It matches the database table of the same name. */
export type PluginValue<T = unknown> = {
  id: string;
  houseId: string;
  plugin: string;
  scope: string;
  key: string;
  value: T;
  createdAt: Date;
  updatedAt: Date;
};

/** A customer's selection for one item: on or off, or a list they entered. */
export type FilterValue = boolean | string[];

/** One thing the plugin lets a customer set. */
export type FilterItem = {
  id: string;
  // FamilyFi's own words are a message, written for whoever reads them; the service's own words are text.
  name: Message | string;
  description?: Message | string;
  section: FilterSection;
  // switch: its own row, on or off. pick: chosen from a list, shown as a chip in the parental,
  // privacy and security sections and found by search in apps and more. enter: a list the
  // customer types, such as websites.
  type: "switch" | "pick" | "enter";
  // What a new rule starts with. A boolean for switch and pick, a list for enter.
  defaultValue: FilterValue;
  // The customer's stored value, which is set if different from defaultValue.
  value: FilterValue;
  // The stored row this item's value comes from, one to one. Null while the item is at its default.
  pluginValue: PluginValue<FilterValue> | null;
};

/** What a plugin supports. */
export type FilterPluginOffer = {
  name: string; // the service's name, e.g. "UniFi Network"
  items: FilterItem[];
  // At least one is true. devices isn't allowed right now, but it's there for future support.
  targets: { devices: boolean; groups: boolean; networks: boolean; household: boolean };
  // The schedule modes the service keeps itself, beside always. Empty if it has none.
  schedules: Exclude<RuleSchedule["mode"], "always">[];
};

/** The hours a schedule covers: null is all day. "HH:MM" in the household's time zone; an end at
 *  or before the start runs into the next day. */
export type RuleScheduleTime = { start: string; end: string } | null;

/** When a filter is on. Days are 0 (Sunday) to 6; dates are "YYYY-MM-DD" in the household's zone. */
export type RuleSchedule =
  | { mode: "always" }
  | { mode: "daily"; time: RuleScheduleTime }
  | { mode: "weekly"; days: number[]; time: RuleScheduleTime }
  | { mode: "once"; date: string; time: RuleScheduleTime }
  | { mode: "custom"; from: string; until: string; days: number[]; time: RuleScheduleTime }; // days: empty is every day

export type RuleImpact =
  | { mode: "groups"; groupIds: string[] }
  | { mode: "networks"; networkIds: string[] };

/** One filter FamilyFi wants the service to have. */
export type Rule = {
  key: string; // unique in the set; a rule may have more than one filter
  ruleId: string;
  name: string;
  enabled: boolean; // false while the rule is off or paused for everyone
  impact: RuleImpact;
  // Empty, or only always entries, means always. Always mixed with another mode is an error.
  schedule: RuleSchedule[];
  values: Record<string, FilterItem>; // item id → the item, its selection in value; an item left out is off
  // MAC addresses. Derived when called, because the groups' devices change.
  devicesImpacted(): Promise<string[]>;
};

/** Why a filter can't be applied. `field` is an item id, or "schedule" or "impact".
 *  `needs`: item ids, any one of which would fix the problem. */
export type RulePolicyProblem = { field: string; message: Message | string; needs?: string[] };

/** What happened to one filter in a sync. */
export type RuleOutcome = { key: string; ruleId: string; error: Message | string | null };

/** One object the plugin would create, change or remove. FamilyFi writes the sentence. */
export type RulePolicyChange = {
  ruleId: string | null;
  name: string; // the object's name in the service
  change: "new" | "changed" | "removed";
  kind: Message | string; // what the service calls it, e.g. "Website filter" or "Profile"
  impact: RuleImpact; // a removed object nobody owns has groups mode with no ids
};

/** A plugin's own storage. FamilyFi supplies it; a plugin never touches the database. */
export type PluginStore = {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  list<T>(prefix?: string): Promise<PluginValue<T>[]>;
};

export interface FilterPlugin {
  /** The plugin's own name, e.g. "unifi". The service's name for people is `offer.name`. */
  name: string;
  /** What the plugin supports. */
  offer(): Promise<FilterPluginOffer>;
  /** The plugin's own objections to one rule. Empty when it has none. */
  check(filter: Rule): RulePolicyProblem[];
  /** What `sync` would create, change and remove for this set. Writes nothing. */
  plan(filters: Rule[]): Promise<RulePolicyChange[]>;
  /**
   * Makes the service match the whole set. One outcome per rule, in the order given.
   *
   * - It writes nothing when the service already matches.
   * - It changes and removes only objects it made. `sync([])` removes all of them.
   * - A rule with problems (`checkAgainstOffer` or `check`) is not applied. Its outcome carries
   *   the first problem's message, and what the plugin made for it earlier stays as it was.
   * - A write that fails is reported in that rule's outcome. The other rules still apply.
   * - Values from several filters on one device combine: a switch or pick is on if any filter
   *   has it on, and entered lists are joined.
   * - `plan` lists exactly what `sync` would then do for rules without problems, and nothing
   *   when the service already matches.
   */
  sync(filters: Rule[]): Promise<RuleOutcome[]>;
}

/** A rule's schedule as a plugin should read it: `[{ mode: "always" }]` when it is empty or holds
 *  only always entries, and otherwise the list unchanged. */
export function collapseSchedule(schedule: RuleSchedule[]): RuleSchedule[] {
  return schedule.every((entry) => entry.mode === "always") ? [{ mode: "always" }] : schedule;
}

/** The problems with a rule that come from asking for something the offer doesn't have. */
export function checkAgainstOffer(offer: FilterPluginOffer, rule: Rule): RulePolicyProblem[] {
  const name = offer.name;
  const problems: RulePolicyProblem[] = [];
  const items = new Map(offer.items.map((item) => [item.id, item]));
  for (const id of Object.keys(rule.values)) {
    if (!items.has(id)) problems.push({ field: id, message: say("errors.filterNothingCalled", { service: name, item: id }) });
  }
  for (const [id, chosen] of Object.entries(rule.values)) {
    const item = items.get(id);
    if (!item) continue;
    const isList = Array.isArray(chosen.value);
    if (isList !== (item.type === "enter")) {
      problems.push({ field: id, message: say("errors.filterValueRefused", { service: name, item: item.name }) });
    }
  }
  const modes = rule.schedule.map((entry) => entry.mode);
  if (modes.includes("always") && modes.some((mode) => mode !== "always")) {
    problems.push({ field: "schedule", message: say("errors.filterAlwaysAndScheduled") });
  }
  const unkept = modes.find((mode) => mode !== "always" && !offer.schedules.includes(mode));
  if (unkept) problems.push({ field: "schedule", message: say("errors.filterScheduleKind", { service: name }) });
  if (rule.impact.mode === "groups" && !offer.targets.groups) {
    problems.push({ field: "impact", message: say("errors.filterNoGroups", { service: name }) });
  }
  if (rule.impact.mode === "networks" && !offer.targets.networks) {
    problems.push({ field: "impact", message: say("errors.filterNoNetworks", { service: name }) });
  }
  return problems;
}
