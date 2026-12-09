/**
 * The Rules list every client shows: which rules a scope shows, how each card reads, and its copy.
 * Every rule takes the same grey mark; its glyph says what the rule blocks, and its switch says
 * whether it is on.
 */
import { ruleParts } from "./filter-rules";
import { DEVICES_COPY } from "./device-list";
import { daysLabel, windowTimes } from "./display";
import type { IconName } from "./icons";
import { ruleStateLine } from "./rule-actions";
import { ruleActivelyBlocking } from "./upstream";
import {
  CURATED_CATEGORY_SLOTS,
  CURATED_SLOT_ICONS,
  ruleLiftedForGroup,
  rulePaused,
  windowSegments,
  type Rule,
  type RuleWindow,
} from "./rules";
import type { Group } from "./types";

type Network = { id: string; name: string };

export type RulesListView = {
  /** The group the list is narrowed to, or undefined for every rule. */
  scoped: Group | undefined;
  list: Rule[];
  /** The groups some rule covers, to narrow the list by. */
  chips: Group[];
  /** The groups no rule covers. */
  unruled: string[];
  newHref: string;
};

export function rulesListView(rules: Rule[], groups: Group[], scope: string | null | undefined): RulesListView {
  const scoped = scope ? groups.find((group) => group.id === scope) : undefined;
  const covered = new Set(rules.flatMap((rule) => rule.groupIds ?? []));
  // Lock DNS, Block countries and Household protections block nothing of a group's own: a group only
  // they cover is still online and unfiltered.
  const filtered = new Set(rules.filter((rule) => rule.builtIn !== "dns" && rule.builtIn !== "countries" && rule.builtIn !== "protections").flatMap((rule) => rule.groupIds ?? []));
  return {
    scoped,
    list: scoped ? rules.filter((rule) => (rule.groupIds ?? []).includes(scoped.id)) : rules,
    chips: groups.filter((group) => covered.has(group.id)),
    unruled: groups.filter((group) => !filtered.has(group.id)).map((group) => group.name),
    newHref: scoped ? `/rules/new?group=${scoped.id}` : "/rules/new",
  };
}

/** Where a scope chip goes: the list for that group, or every rule. */
export function rulesScopeHref(groupId: string | null): string {
  return groupId ? `/rules?group=${groupId}` : "/rules";
}

/** A rule's own page. Quarantine cannot be edited, so it opens the devices it holds instead; Block countries has its own editor at its id. */
export function ruleHref(rule: Pick<Rule, "id"> & Partial<Pick<Rule, "builtIn">>): string {
  return rule.builtIn === "quarantine" ? "/devices" : `/rules/${rule.id}`;
}

/** Whether a rule has a page to edit it on: every rule but quarantine, which is never edited. */
export function ruleEditable(rule: Partial<Pick<Rule, "builtIn">>): boolean {
  return rule.builtIn !== "quarantine";
}

/** Who a rule covers, by name: its groups, or its whole networks. */
export function ruleAppliesTo(
  rule: Pick<Rule, "scope" | "groupIds" | "networkIds"> & Partial<Pick<Rule, "builtIn">>,
  groups: Pick<Group, "id" | "name">[],
  networks: Network[],
): string[] {
  if (rule.builtIn === "quarantine") return [RULES_COPY.unassigned];
  // Block countries switched on with no groups covers every group.
  if (rule.builtIn === "countries" && rule.scope === "group" && (rule.groupIds ?? []).length === 0) return [RULES_COPY.everyGroup];
  // Household protections naming no group covers everyone, the groups added later too.
  if (rule.builtIn === "protections" && rule.scope === "group" && (rule.groupIds ?? []).length === 0) return [RULES_COPY.everyone];
  return rule.scope === "network"
    ? (rule.networkIds ?? []).map((id) => networks.find((network) => network.id === id)?.name ?? "Network")
    : (rule.groupIds ?? []).map((id) => groups.find((group) => group.id === id)?.name ?? "Deleted group");
}

/** When a rule blocks, a line per window: "Always", or each window's times and days, named when there are several. */
export function ruleWhenLines(rule: Pick<Rule, "mode" | "windows">): { key: string; times: string; days?: string }[] {
  if (rule.mode === "always") return [{ key: "always", times: "Always" }];
  return (rule.windows ?? []).map((window) => ({
    key: window.id,
    times: `${(rule.windows ?? []).length > 1 && window.name ? `${window.name} · ` : ""}${windowTimes(window.start, window.end)}`,
    days: daysLabel(window.days),
  }));
}

/** A rule that is off or paused reads quieter. */
export function ruleCardDimmed(rule: Pick<Rule, "enabled" | "pause">, now: Date): boolean {
  return !rule.enabled || rulePaused(rule, now);
}

/**
 * A rule in one line under its name, as a stacked card shows it closed, in the colour that says
 * whether it is doing anything: off, paused or allowed, blocking now, or on with its schedule.
 * `tone` is a `--ff-*` token name.
 */
export function ruleStatus(
  rule: Pick<Rule, "enabled" | "mode" | "windows" | "pause" | "scope" | "groupIds" | "groupPauses">,
  timezone: string,
  now: Date,
): { line: string; tone: "muted" | "paused" | "danger" | "on" } {
  if (!rule.enabled) return { line: "Off · Not enforced", tone: "muted" };
  const paused = ruleStateLine(rule, timezone, now);
  if (paused) return { line: paused, tone: "paused" };
  // Lifted for each group it covers, one by one, the rule blocks no one even inside a window.
  const lifts =
    rule.scope === "group" && (rule.groupIds ?? []).length > 0
      ? (rule.groupIds ?? []).map((id) =>
          (rule.groupPauses ?? []).find((item) => item.groupId === id && ruleLiftedForGroup(rule, id, now)),
        )
      : [];
  if (lifts.length && lifts.every(Boolean)) {
    const kinds = new Set(lifts.map((item) => item!.pause.kind));
    const verb = kinds.size > 1 ? "Paused or allowed" : kinds.has("allow") ? "Allowed" : "Paused";
    return { line: `${verb} for every group`, tone: "paused" };
  }
  if (ruleActivelyBlocking(rule, timezone, now)) {
    return { line: "On · Blocking now", tone: "danger" };
  }
  const [first] = ruleWhenLines(rule);
  return { line: `On · ${first ? `${first.times}${first.days ? ` · ${first.days}` : ""}` : "No windows"}`, tone: "on" };
}

/** The words on a rule's switch: Quarantine says Enforced, as it does on Devices; every other rule On. */
export function ruleToggleLabels(rule: Partial<Pick<Rule, "builtIn">>): { onLabel?: string; offLabel?: string } {
  return rule.builtIn === "quarantine" ? { onLabel: DEVICES_COPY.quarantineOn, offLabel: DEVICES_COPY.quarantineOff } : {};
}

/** The rule's glyph on its mark, which is one shape for every rule: what it blocks, or its built-in's own glyph. */
export function ruleMarkSpec(rule: Pick<Rule, "kind" | "targetIds"> & Partial<Pick<Rule, "builtIn" | "picks" | "domains" | "sitesDeny" | "sitesAllow">>): { icon: IconName } {
  if (rule.builtIn === "quarantine") return { icon: "shield-warning" };
  if (rule.builtIn === "dns" || rule.builtIn === "protections") return { icon: "shield-check" };
  if (rule.builtIn === "countries") return { icon: "globe-hemisphere-west" };
  if (rule.kind === "internet") return { icon: "globe-simple" };
  if (rule.kind === "app") return { icon: "app-window" };
  if (rule.kind === "domain") return { icon: "link-simple" };
  // A filter rule (v2) by what it holds: one kind of thing gets that kind's glyph.
  const parts = ruleParts(rule);
  const slot = CURATED_CATEGORY_SLOTS.find((item) => parts.categoryIds.includes(item.categoryId));
  const only = (count: number) => !slot && parts.categoryIds.length + parts.content.length + parts.appIds.length + parts.domains.length + parts.allow.length === count;
  if (rule.kind === "filter" && parts.appIds.length && only(parts.appIds.length)) return { icon: "app-window" };
  if (rule.kind === "filter" && parts.domains.length + parts.allow.length && only(parts.domains.length + parts.allow.length)) return { icon: "link-simple" };
  return { icon: slot ? CURATED_SLOT_ICONS[slot.slot] : "prohibit" };
}

/** The minutes a rule blocks on a 24-hour bar, any day. */
export function ruleBarBands(rule: {
  mode: Rule["mode"];
  windows?: Pick<RuleWindow, "start" | "end">[];
}): { from: number; to: number }[] {
  return rule.mode === "always" ? [{ from: 0, to: 1440 }] : (rule.windows ?? []).flatMap(windowSegments);
}

/** The 24-hour bar's labels, evenly spaced. */
export const RULE_BAR_TICKS = ["12 AM", "6 AM", "Noon", "6 PM", "12 AM"] as const;

/** What turning a rule on or off says. */
export function ruleToggleNotice(rule: Pick<Rule, "name" | "enabled">): string {
  return `${rule.name} turned ${rule.enabled ? "off" : "on"}. FamilyFi writes it to the gateway next.`;
}

export const RULES_COPY = {
  title: "Rules",
  subtitle: "What is blocked, when, and for whom",
  newRule: "New rule",
  /** Beside a built-in rule's name on its card: FamilyFi made it, and it cannot be deleted. */
  builtIn: "Built-in",
  scopeLabel: "Show rules for",
  all: "All",
  when: "When",
  appliesTo: "Applies to",
  unassigned: "Unassigned devices",
  everyGroup: "Every group",
  everyone: "Everyone",
  edit: "Edit",
  footnote:
    "Each window is a separate entry on your gateway. Sync shows whether your gateway has your changes.",
} as const;

/** A group with no rules: it stays online and unfiltered. */
export function noRulesFor(group: Pick<Group, "name" | "kind">): string {
  return `No rules for ${group.name} yet. ${group.kind === "things" ? "Its devices" : "Their devices"} stay online and unfiltered.`;
}

/** The groups no rule covers, in a sentence. */
export function unruledLine(names: string[]): string {
  return `No rules: ${names.join(", ")}. They stay online and unfiltered.`;
}
