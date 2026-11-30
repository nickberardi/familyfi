import { blockSwitch, blockSwitchWrite } from "./block-switch";
import { blockButtonRule, groupHeaderActions, groupStatus, groupStatusParts, rulesBlockingGroup, type GroupStatusParts } from "./group-actions";
import { groupScopedRules, type Rule } from "./rules";
import type { Group } from "./types";

/** What the card's Unblock button does now: lifts a pause alone, unblocks the group, or lifts its Block button default for it. */
export type GroupUnblockRun = "unblockNow" | "unblock" | "pauseRule";

/** What turning the Blocked switch on does: pauses all internet, ends the group's unblock, or puts its Block button default back. */
export type GroupBlockRun = "block" | "resume" | "resumeRule";

/**
 * A group card as FamilyFi draws it, for a client that does not draw it from FamilyFi's own code
 * (`GET /groups?include=status`, such as Home Assistant): its badge, the line under it, the Blocked
 * switch (`blockSwitch`), what its Unblock button does while it shows one, and what turning the
 * switch on does (`blockSwitchWrite`).
 */
export type GroupCardStatus = {
  badge: GroupStatusParts["badge"];
  /** The line under the name; absent when the badge says it all. */
  line?: string;
  change: GroupStatusParts["change"];
  /** The Blocked switch: on exactly while the badge reads Blocked, its Block button default blocking included. */
  blocked: boolean;
  /** Present only while the card's button is Unblock. */
  unblock?: { run: GroupUnblockRun; ruleId?: string; name?: string };
  /** Present only while the switch is off: what turning it on sends. */
  block?: { run: GroupBlockRun; ruleId?: string; name?: string };
  /** Whether all internet is off for the group now: a pause, or an internet rule's window. Never follows the Block button default. */
  internet: boolean;
  /** Each category, app or website rule covering the group, by its own name, and whether it blocks the group now. */
  rules: GroupRuleStatus[];
};

/**
 * One of the group's category, app or website rules. `blocking` is whether it is in force for the
 * group now: switched on, not paused for everyone, not lifted for the group, in one of its windows
 * (an always-on rule always is). `until` is when its windows end, only while it blocks and they end.
 */
export type GroupRuleStatus = { id: string; name: string; blocking: boolean; until?: string };

export function groupCardStatus(group: Group, rules: Rule[], timezone: string, now: Date): GroupCardStatus {
  const { badge, detail, change } = groupStatusParts(group, rules, timezone, now);
  const { action } = groupHeaderActions(group, rules, timezone, now);
  const unblock =
    action.label === "Unblock" && (action.run === "unblockNow" || action.run === "unblock" || action.run === "pauseRule")
      ? { run: action.run, ...(action.ruleId ? { ruleId: action.ruleId, name: action.name ?? "" } : {}) }
      : null;
  const blocked = blockSwitch(group, rules, timezone, now).on;
  return {
    badge,
    ...(detail ? { line: detail } : {}),
    change,
    blocked,
    ...(unblock ? { unblock } : {}),
    internet: internetOff(group, rules, timezone, now),
    rules: ruleStatuses(group, rules, timezone, now),
    ...(blocked ? {} : { block: blockRun(group, rules, now) }),
  };
}

/** `blockSwitchWrite`'s turn-on, named the way `unblock` names its run. */
function blockRun(group: Group, rules: Rule[], now: Date): NonNullable<GroupCardStatus["block"]> {
  const { path } = blockSwitchWrite(group, rules, now, true);
  if (path.endsWith("/unblock/end")) return { run: "resume" };
  const button = blockButtonRule(group, rules);
  if (button && path.endsWith(`/rules/${button.id}/resume`)) return { run: "resumeRule", ruleId: button.id, name: button.name };
  return { run: "block" };
}

function internetOff(group: Group, rules: Rule[], timezone: string, now: Date): boolean {
  const { tone } = groupStatus(group, rules, timezone, now);
  return tone === "paused" || tone === "off";
}

/** Rules go by their own names, never by the categories in them; built-in rules are protection, not blocks on the group. */
function ruleStatuses(group: Group, rules: Rule[], timezone: string, now: Date): GroupRuleStatus[] {
  const blocking = new Map(rulesBlockingGroup(group, rules, timezone, now).map((rule) => [rule.ruleId, rule.until]));
  return groupScopedRules(rules, group.id)
    .filter((rule) => rule.kind !== "internet" && !rule.builtIn)
    .map((rule) => {
      const until = blocking.get(rule.id);
      return { id: rule.id, name: rule.name, blocking: blocking.has(rule.id), ...(until ? { until } : {}) };
    });
}
