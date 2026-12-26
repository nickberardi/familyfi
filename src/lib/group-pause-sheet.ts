import type { Words } from "@/i18n/words";
import { groupRulePause, groupUnblock, rulesToUnblock, type GroupLiftState } from "./group-actions";
import {
  groupRuleSheetBody,
  groupRuleSheetTitle,
  noEndTime,
  pauseSheetBody,
  pauseSheetCustom,
  pauseSheetOptions,
  pauseSheetTitle,
  rulePauseSheetCustom,
  rulePauseSheetOptions,
  timedLiftOptions,
  unblockSheetBody,
  unblockSheetCustom,
  unblockSheetOptions,
  unblockSheetTitle,
  withCustomChoices,
  withRequest,
  type CustomPause,
  type PauseSheetMode,
  type PauseSheetOption,
} from "./pause-sheet";
import { internetWindowsForGroup, ruleInternetWindows, type Rule } from "./rules";
import type { Device, Group } from "./types";

/**
 * Which sheet a group card opens: its block (all internet off), its unblock, or a pause of one of
 * its rule areas for it alone (`ruleIds`, called `name` in the copy). Each comes in `pause` (the
 * first time) and `extend` (More time). A child's waiting ask opens its answer sheet (`ask`).
 */
export type GroupSheetTarget =
  | { kind: "block"; mode: PauseSheetMode }
  | { kind: "unblock"; mode: PauseSheetMode }
  | { kind: "rule"; ruleIds: string[]; name: string; mode: PauseSheetMode; wording?: "unblock" }
  /** The answer sheet for a child's waiting ask (`askSheetChoices` in `group-ask.ts`). */
  | { kind: "ask" };

/** A sheet that blocks or lifts with times (`groupSheet`); the ask's answer sheet is its own. */
export type GroupPauseSheetTarget = Exclude<GroupSheetTarget, { kind: "ask" }>;

/**
 * What one device's choices need besides its group's (`deviceSheet`, which also writes the body): its
 * group's pause while its Unblock would lift that without ending it (`groupBlock`, with the note that
 * says when it ends: "when Cassie’s block ends"); and its own unblock, which More time extends.
 */
export type DeviceSheetParts = { groupBlock: { note: string; until: string | null } | null; unblock: GroupLiftState | null };

/**
 * A group sheet as every client shows it: its title and body, the choices from the group's rules
 * now, and the picker's button (`confirm`). `choices` adds the device's last custom choice
 * (`recent`) and For… and Until…; `custom` turns a picked time into the option to apply, at the
 * moment of the tap (`at`) so a sheet left open never sends an end already passed.
 * With `device`, `group` and `rules` are one device's, as a group of one, and every choice has an end.
 */
export function groupSheet(
  group: Group,
  rules: Rule[],
  devices: Pick<Device, "groupId" | "hostname" | "name">[],
  target: GroupPauseSheetTarget,
  timezone: string,
  now: Date,
  recent: CustomPause | null = null,
  device: DeviceSheetParts | undefined,
  words: Words,
) {
  const { t } = words;
  const { mode } = target;
  const unblocking = target.kind === "unblock" || (target.kind === "rule" && target.wording === "unblock");
  const confirm = mode === "extend" ? t("groups.sheetAddTime") : target.kind === "block" ? t("groups.actionBlock") : unblocking ? t("groups.actionUnblock") : t("groups.actionPause");
  let sheet: { title: string; body: string; options: PauseSheetOption[]; custom: (custom: CustomPause, at?: Date) => PauseSheetOption | null };
  if (target.kind === "block") {
    const deviceNames = devices.filter((device) => device.groupId === group.id).map((device) => device.name ?? device.hostname ?? "");
    sheet = {
      title: pauseSheetTitle(group, mode, words),
      body: pauseSheetBody(group, mode, deviceNames, words),
      options: pauseSheetOptions(group, internetWindowsForGroup(rules, group.id, now), mode, timezone, now, words),
      custom: (custom, at = now) => pauseSheetCustom(group, custom, mode, timezone, at, words),
    };
  } else if (target.kind === "unblock") {
    const unblock = device ? device.unblock : groupUnblock(group, rules, now);
    const lifted = rulesToUnblock(group, rules, timezone, now);
    const groupBlock = device?.groupBlock;
    const blocking = groupBlock ? [...lifted, { name: "", until: groupBlock.until }].sort((a, b) => lasts(b.until) - lasts(a.until)) : lifted;
    sheet = {
      title: unblockSheetTitle(group, mode, words),
      body: unblockSheetBody(group, lifted, mode, words),
      options: unblockSheetOptions(unblock, blocking, mode, timezone, now, words).map((option) =>
        device && option.request.kind === "current" ? withRequest(option, { ...option.request, ends: blocking[0]!.until ?? undefined }, groupBlock?.until && !lifted.length ? groupBlock.note : undefined) : option,
      ),
      custom: (custom, at = now) => unblockSheetCustom(unblock, custom, mode, timezone, at, words),
    };
  } else {
    const zone = rules.filter((rule) => target.ruleIds.includes(rule.id));
    const paused = groupRulePause(group, zone, now);
    const pause = { active: Boolean(paused), until: paused?.until ?? null, kind: "pause" as const, by: paused?.by ?? null };
    sheet = {
      title: groupRuleSheetTitle(group, target.name, mode, target.wording, words),
      body: groupRuleSheetBody(group, target.name, mode, target.wording, words),
      options: rulePauseSheetOptions({ pause }, zone.flatMap(ruleInternetWindows), mode, timezone, now, target.wording, words),
      custom: (custom, at = now) => rulePauseSheetCustom({ pause }, custom, mode, timezone, at, words),
    };
  }
  if (device) {
    sheet.options = sheet.options.filter((option) => !noEndTime(option));
    // With no end to wait for, Unblock starts with the times every other sheet starts with.
    if (target.kind === "unblock" && sheet.options.length === 0) sheet.options = timedLiftOptions(null, false, timezone, now, words);
  }
  return { ...sheet, confirm, choices: withCustomChoices(sheet.options, recent && sheet.custom(recent), words) };
}

/** An end as a number to sort by; none is the longest. */
function lasts(until: string | null): number {
  return until === null ? Number.MAX_SAFE_INTEGER : Date.parse(until);
}
