import type { Words } from "@/i18n/words";
import { asShownGroup, ownBlock, ownUnblock, shownBlock } from "./device-overrides";
import { groupHeaderActions, groupState, groupStatusParts, groupUnblock, type GroupActionSpec, type GroupMenuItem, type GroupStatusParts } from "./group-actions";
import { groupLift, type Rule } from "./rules";
import type { Device, Group } from "./types";

/*
 * What one device's row and page say and offer: its group's own status and button functions
 * (`group-actions.ts`), run on the device as a group of one. Only what differs from a group card is
 * here: no Online badge, Unblocked during any unblock, and no choice that would act on the whole
 * group. The `devices` vectors in `tests/fixtures/display-vectors.json` pin it.
 */

export type DeviceStatus = {
  /** Null: not blocked. Online would read as connected to the network. */
  badge: "blocked" | "unblocked" | "limited" | null;
  /** The group card's line for the device. With no badge a row leaves it out, and only the device's page shows it. */
  detail: string;
  change: GroupStatusParts["change"];
  /** How it compares with the rest of its group, on the device's page and pop-up only. */
  note: string;
};

export function deviceStatus(device: Device, group: Group, rules: Rule[], timezone: string, now: Date, words: Words): DeviceStatus {
  const own = asShownGroup(device, group, rules, now);
  const { detail, change } = groupStatusParts(own.group, own.rules, timezone, now, words);
  const badge = badgeOf(own.group, own.rules, timezone, now);
  const rest = badgeOf(group, rules, timezone, now);
  const excused = own.rules.some((rule) => liftedAlone(rule.id, own.rules, group, rules, now));
  return { badge, detail, change: badge ? change : "none", note: noteOf(group, badge, rest, ownBlock(device, now) !== null, excused, words) };
}

/** The group card's badge as a device has it. */
function badgeOf(group: Group, rules: Rule[], timezone: string, now: Date): DeviceStatus["badge"] {
  const { badge } = groupState(group, rules, timezone, now);
  if (badge !== "online") return badge;
  return groupUnblock(group, rules, now) ? "unblocked" : null;
}

/** Whether the rule (its group's pause included) is lifted for the device and not for its group, which alone can put back a rule it lifted. */
function liftedAlone(ruleId: string | undefined, ownRules: Rule[], group: Group, rules: Rule[], now: Date): boolean {
  const lifted = (list: Rule[]) => list.some((rule) => rule.id === ruleId && groupLift(rule, group.id, now));
  return lifted(ownRules) && !lifted(rules);
}

/** The grey line: the device's state (`badge`) beside the rest of its group's (`rest`). `excused`: it has a lift of its own. */
function noteOf(group: Group, badge: DeviceStatus["badge"], rest: DeviceStatus["badge"], blockedAlone: boolean, excused: boolean, { t }: Words): string {
  const { name } = group;
  const s = endsInS(name);
  if (group.deviceCount === 1) return t(s ? "groups.deviceNoteFollowsEndingInS" : "groups.deviceNoteFollows", { name });
  if (badge === "blocked") {
    return blockedAlone && rest !== "blocked"
      ? t(s ? "groups.deviceNoteBlockedAloneEndingInS" : "groups.deviceNoteBlockedAlone", { name })
      : t(s ? "groups.deviceNoteBlockedTogetherEndingInS" : "groups.deviceNoteBlockedTogether", { name });
  }
  if (rest === "blocked") return t(s ? "groups.deviceNoteRestBlockedEndingInS" : "groups.deviceNoteRestBlocked", { name });
  if (badge === "unblocked" && rest === "unblocked") return t(s ? "groups.deviceNoteUnblockedTogetherEndingInS" : "groups.deviceNoteUnblockedTogether", { name });
  if (badge === "limited") return t(s ? "groups.deviceNoteLimitedTogetherEndingInS" : "groups.deviceNoteLimitedTogether", { name });
  if (excused) return t(s ? "groups.deviceNoteExcusedEndingInS" : "groups.deviceNoteExcused", { name });
  return t(s ? "groups.deviceNoteNotBlockedEndingInS" : "groups.deviceNoteNotBlocked", { name });
}

/** Whether a name ends in s, as "Games" does: English writes "Games’ devices", so a sentence about what is theirs has an entry for each. */
export function endsInS(name: string): boolean {
  return /s$/i.test(name);
}

/**
 * The device's button, its More time and its dropdown, each acting on this device alone. What its
 * group did cannot be resumed, given more time or put back for one device, so then the button is
 * Block, for all its internet, and the dropdown leaves out "Block <rule> again".
 */
export function deviceHeaderActions(
  device: Device,
  group: Group,
  rules: Rule[],
  timezone: string,
  now: Date,
  words: Words,
): { action: GroupActionSpec; more: GroupActionSpec | null; menu: GroupMenuItem[] } {
  const own = asShownGroup(device, group, rules, now);
  const header = groupHeaderActions(own.group, own.rules, timezone, now, undefined, words);
  const alone = (ruleId: string | undefined) => liftedAlone(ruleId, own.rules, group, rules, now);
  const menu = header.menu.filter((item) => item.run !== "resume" || item.ruleIds.every(alone));
  const { run } = header.action;

  if (own.group.suspension.active) {
    const mine = shownBlock(device, group, now) !== null;
    // Unblock from the group's pause asks until when, and the pause's end is one of the choices.
    const action: GroupActionSpec = mine && !group.suspension.active ? header.action : { label: words.t("groups.actionUnblock"), run: "unblock" };
    return { action, more: mine ? header.more : null, menu };
  }
  const groupsOwn =
    (run === "resume" && (!ownUnblock(device, now) || groupHeaderActions(group, rules, timezone, now, undefined, words).action.run === "resume")) ||
    (run === "resumeRule" && !alone(header.action.ruleId));
  if (groupsOwn) return { action: { label: words.t("groups.actionBlock"), run: "block" }, more: null, menu: menu.filter((item) => item.run !== "blockInternet") };
  return { ...header, menu };
}
