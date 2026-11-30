import { blockSwitch, blockSwitchWrite } from "./block-switch";
import { blockButtonRule, groupHeaderActions, groupStatusParts, type GroupStatusParts } from "./group-actions";
import type { Rule } from "./rules";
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
};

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
