/**
 * Pause in core (issue 618, PR4 of its plan): the one place that turns pauses, breaks, rule lifts,
 * allowances, rule pauses and quarantine's pause into an entry's `on` or `off`, and decides whether a
 * group's pause block entry exists. Planners read only what these give; `docs/group-states.md` is
 * the authority on what each verb means.
 *
 * - A group's pause is its hidden block rule (`Rule.systemGroupId`): while the group is paused the
 *   rule is enabled and compiles to one `everything` entry, always on; otherwise it has no entry.
 * - A break (a yes to a child's ask for a length) pauses that block rule: its entry is `off` until
 *   the break ends, then blocks again until the pause's own end.
 * - A rule pause or rule allow switches every entry of the rule `off`; a rule lift or allowance for
 *   one group switches that group's entries of the rule `off`. Each stays on the gateway, disabled.
 * - A pause of the built-in quarantine rule switches quarantine's entries `off`.
 */

import { isSuspended } from "@/lib/schedule";

/** What core reads off a saved rule to set its entries' state. */
export type RuleStateInput = {
  enabled: boolean;
  /** A rule pause or rule allow is active: every entry of the rule is off, until it ends. */
  paused: boolean;
  /** A group's pause block rule: it has entries only while it is enabled (the group is paused). */
  system: boolean;
  /** Groups with a rule lift or allowance on the rule now: their entries of it are off. */
  liftedGroupIds: string[];
};

/** The state inputs of a saved rule at a moment: its pause, whether it is a pause block rule, and the groups lifted from it. */
export function ruleStateInput(
  rule: { enabled: boolean; pauseActive: boolean; pauseUntil: Date | null; systemGroupId: string | null; groups: { groupId: string; pauseActive: boolean; pauseUntil: Date | null }[] },
  now: Date,
): RuleStateInput {
  const suspended = (pause: { active: boolean; until: Date | null }) => isSuspended(pause, now);
  return {
    enabled: rule.enabled,
    paused: suspended({ active: rule.pauseActive, until: rule.pauseUntil }),
    system: rule.systemGroupId !== null,
    liftedGroupIds: rule.groups.filter((link) => suspended({ active: link.pauseActive, until: link.pauseUntil })).map((link) => link.groupId),
  };
}

/** Whether the rule has entries at all: a group's pause block rule has none while the group is not paused. */
export function ruleHasEntries(rule: RuleStateInput): boolean {
  return !rule.system || rule.enabled;
}

/** Whether the rule's entries are on, for every target it has: off while disabled, paused or on a break. */
export function ruleOn(rule: RuleStateInput): boolean {
  return rule.enabled && !rule.paused;
}

/** The state of the rule's entries for one group: off too while the rule is lifted or allowed for that group. */
export function ruleOnForGroup(rule: RuleStateInput, groupId: string): boolean {
  return ruleOn(rule) && !rule.liftedGroupIds.includes(groupId);
}

/** Whether quarantine's entries are on: its switch, unless the built-in quarantine rule is paused. */
export function quarantineOn(enforced: boolean, paused: boolean): boolean {
  return enforced && !paused;
}
