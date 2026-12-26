/**
 * The Rules list every client shows: which rules a scope shows, how each card reads, and its copy.
 * Every rule takes the same grey mark; its glyph says what the rule blocks, and its switch says
 * whether it is on.
 */
import type { Words } from "@/i18n/words";
import { devicesCopy } from "./device-list";
import { daysLabel, windowTimes } from "./display";
import type { IconName } from "./icons";
import { ruleStateLine } from "./rule-actions";
import { ruleActivelyBlocking } from "./upstream";
import {
  ruleName,
  CURATED_CATEGORY_SLOTS,
  CURATED_SLOT_ICONS,
  ruleBlocks,
  ruleCategoryIds,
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
  // Lock DNS and Block countries block nothing of a group's own: a group only they cover is still
  // online and unfiltered.
  const filtered = new Set(rules.filter((rule) => rule.builtIn !== "dns" && rule.builtIn !== "countries").flatMap((rule) => rule.groupIds ?? []));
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
  { t }: Words,
): string[] {
  if (rule.builtIn === "quarantine") return [t("rules.unassigned")];
  // Block countries switched on with no groups covers every group.
  if (rule.builtIn === "countries" && rule.scope === "group" && (rule.groupIds ?? []).length === 0) return [t("rules.everyGroup")];
  return rule.scope === "network"
    ? (rule.networkIds ?? []).map((id) => networks.find((network) => network.id === id)?.name ?? t("rules.someNetwork"))
    : (rule.groupIds ?? []).map((id) => groups.find((group) => group.id === id)?.name ?? t("rules.deletedGroup"));
}

/** When a rule blocks, a line per window: "Always", or each window's times and days, named when there are several. */
export function ruleWhenLines(rule: Pick<Rule, "mode" | "windows">, words: Words): { key: string; times: string; days?: string }[] {
  if (rule.mode === "always") return [{ key: "always", times: words.t("rules.always") }];
  return (rule.windows ?? []).map((window) => ({
    key: window.id,
    times: `${(rule.windows ?? []).length > 1 && window.name ? `${window.name} · ` : ""}${windowTimes(window.start, window.end, words)}`,
    days: daysLabel(window.days, words),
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
  words: Words,
): { line: string; tone: "muted" | "paused" | "danger" | "on" } {
  const { t } = words;
  if (!rule.enabled) return { line: t("rules.statusOff"), tone: "muted" };
  const paused = ruleStateLine(rule, timezone, now, words);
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
    return { line: t(kinds.size > 1 ? "rules.statusLiftedAll" : kinds.has("allow") ? "rules.statusAllowedAll" : "rules.statusPausedAll"), tone: "paused" };
  }
  if (ruleActivelyBlocking(rule, timezone, now)) {
    return { line: t("rules.statusBlocking"), tone: "danger" };
  }
  const [first] = ruleWhenLines(rule, words);
  if (!first) return { line: t("rules.statusNoWindows"), tone: "on" };
  return { line: [t("rules.on"), first.times, first.days].filter(Boolean).join(" · "), tone: "on" };
}

/** The words on a rule's switch: Quarantine says Enforced, as it does on Devices; every other rule On. */
export function ruleToggleLabels(rule: Partial<Pick<Rule, "builtIn">>, words: Words): { onLabel?: string; offLabel?: string } {
  return rule.builtIn === "quarantine" ? { onLabel: devicesCopy(words).quarantineOn, offLabel: devicesCopy(words).quarantineOff } : {};
}

/** The rule's glyph on its mark, which is one shape for every rule: what it blocks, or its built-in's own glyph. */
export function ruleMarkSpec(rule: Pick<Rule, "kind"> & Partial<Pick<Rule, "builtIn" | "filterValues">>): { icon: IconName } {
  if (rule.builtIn === "quarantine") return { icon: "shield-warning" };
  if (rule.builtIn === "dns") return { icon: "shield-check" };
  if (rule.builtIn === "countries") return { icon: "globe-hemisphere-west" };
  const blocks = ruleBlocks(rule);
  if (blocks === "internet") return { icon: "globe-simple" };
  if (blocks === "apps") return { icon: "app-window" };
  if (blocks === "websites") return { icon: "link-simple" };
  const slot = blocks === "categories" ? CURATED_CATEGORY_SLOTS.find((item) => ruleCategoryIds(rule).includes(item.categoryId)) : undefined;
  return { icon: slot ? CURATED_SLOT_ICONS[slot.slot] : "prohibit" };
}

/** The minutes a rule blocks on a 24-hour bar, any day. */
export function ruleBarBands(rule: {
  mode: Rule["mode"];
  windows?: Pick<RuleWindow, "start" | "end">[];
}): { from: number; to: number }[] {
  return rule.mode === "always" ? [{ from: 0, to: 1440 }] : (rule.windows ?? []).flatMap(windowSegments);
}

/** What turning a rule on or off says. */
export function ruleToggleNotice(rule: Pick<Rule, "name" | "enabled"> & Partial<Pick<Rule, "builtIn">>, words: Words): string {
  return words.t(rule.enabled ? "rules.noticeTurnedOff" : "rules.noticeTurnedOn", { rule: ruleName(rule, words) });
}

export function rulesCopy({ t }: Words) {
  return {
    title: t("rules.listTitle"),
    subtitle: t("rules.listSubtitle"),
    newRule: t("rules.newRule"),
    /** Beside a built-in rule's name on its card: FamilyFi made it, and it cannot be deleted. */
    builtIn: t("rules.builtInTag"),
    scopeLabel: t("rules.scopeLabel"),
    all: t("rules.scopeAll"),
    when: t("rules.when"),
    appliesTo: t("rules.appliesTo"),
    edit: t("rules.edit"),
    footnote: t("rules.footnote"),
  };
}

/** A group with no rules: it stays online and unfiltered. */
export function noRulesFor({ name, kind }: Pick<Group, "name" | "kind">, { t }: Words): string {
  return t(kind === "things" ? "rules.noRulesThings" : "rules.noRulesPerson", { name });
}

/** The groups no rule covers, in a sentence. */
export function unruledLine(names: string[], { t }: Words): string {
  return t("rules.unruled", { names: names.join(", "), count: names.length });
}
