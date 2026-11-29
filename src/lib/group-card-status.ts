import { blockSwitch } from "./block-switch";
import { groupHeaderActions, groupStatusParts, type GroupStatusParts } from "./group-actions";
import type { Rule } from "./rules";
import type { Group } from "./types";

/** What the card's Unblock button does now: lifts a pause alone, unblocks the group, or lifts its Block button default for it. */
export type GroupUnblockRun = "unblockNow" | "unblock" | "pauseRule";

/**
 * A group card as FamilyFi draws it, for a client that does not draw it from FamilyFi's own code
 * (`GET /groups?include=status`, such as Home Assistant): its badge, the line under it, the Blocked
 * switch (`blockSwitch`), and what its Unblock button does while it shows one.
 */
export type GroupCardStatus = {
  badge: GroupStatusParts["badge"];
  /** The line under the name; absent when the badge says it all. */
  line?: string;
  change: GroupStatusParts["change"];
  /** The Blocked switch: on exactly while the group's internet is off. */
  blocked: boolean;
  /** Present only while the card's button is Unblock. */
  unblock?: { run: GroupUnblockRun; ruleId?: string; name?: string };
};

export function groupCardStatus(group: Group, rules: Rule[], timezone: string, now: Date): GroupCardStatus {
  const { badge, detail, change } = groupStatusParts(group, rules, timezone, now);
  const { action } = groupHeaderActions(group, rules, timezone, now);
  const unblock =
    action.label === "Unblock" && (action.run === "unblockNow" || action.run === "unblock" || action.run === "pauseRule")
      ? { run: action.run, ...(action.ruleId ? { ruleId: action.ruleId, name: action.name ?? "" } : {}) }
      : null;
  return {
    badge,
    ...(detail ? { line: detail } : {}),
    change,
    blocked: blockSwitch(group, rules, timezone, now).on,
    ...(unblock ? { unblock } : {}),
  };
}
