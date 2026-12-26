import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import { endsInS } from "./device-actions";
import { deviceName } from "./device-assign";
import { asShownGroup, ownBlock, ownLift, ownPauseLift, ownUnblock } from "./device-overrides";
import { groupSheet, type GroupPauseSheetTarget } from "./group-pause-sheet";
import { blockedNotice, capitalised, devicePath, pauseUntil, ruleUnblockedNotice, unblockedNotice, undoAction } from "./group-writes";
import type { HouseholdStore } from "./household-store";
import { groupRuleSheetBody, type CustomPause, type PauseSheetRequest } from "./pause-sheet";
import type { Rule } from "./rules";
import type { Device, Group } from "./types";

/**
 * One device's sheets, and what they and its button send. The choices are its group's, for the
 * device as a group of one, but each has an end, since nothing one device does alone is forever. Every
 * request goes to the device's own address, so its group never changes. The verbs and bodies are the
 * group's own (`group-writes.ts`).
 */

type Mutate = HouseholdStore["mutate"];

/**
 * The device's sheet, as `groupSheet` makes its group's. While the group's pause blocks the device,
 * the pause's end is among the ends Unblock's first choice waits for. So is that of a pause on a break,
 * which the server would lift too.
 */
export function deviceSheet(
  device: Device,
  group: Group,
  rules: Rule[],
  target: GroupPauseSheetTarget,
  timezone: string,
  now: Date,
  recent: CustomPause | null = null,
  words: Words,
): ReturnType<typeof groupSheet> {
  const own = asShownGroup(device, group, rules, now);
  const { active, until, resumesAt } = group.suspension;
  const pausedWithGroup = active && own.group.suspension.active;
  const onBreak = Boolean(resumesAt && Date.parse(resumesAt) > now.getTime()) && !ownPauseLift(device, now);
  const sheet = groupSheet(
    // The titles name whatever they are given: here, the device.
    { ...own.group, name: deviceName(device, words) },
    own.rules,
    [],
    // For one device a rule is only ever unblocked, never paused.
    target.kind === "rule" ? { ...target, wording: "unblock" } : target,
    timezone,
    now,
    recent,
    {
      groupBlock: pausedWithGroup || onBreak ? { note: words.t(endsInS(group.name) ? "groups.deviceSheetWhenBlockEndsEndingInS" : "groups.deviceSheetWhenBlockEnds", { name: group.name }), until } : null,
      unblock: ownUnblock(device, now),
    },
    words,
  );
  const onlyTimes = !sheet.options.some((option) => option.request.kind === "current");
  return { ...sheet, body: sheetBody(group, target, onlyTimes, words) };
}

/**
 * The sheet's body, which says that the rest of the group stays as it is, when there is a rest.
 * `onlyTimes`: Unblock has no first choice that waits for what blocks now, so each choice lifts every rule.
 */
function sheetBody(group: Group, target: GroupPauseSheetTarget, onlyTimes: boolean, words: Words): string {
  const longer = target.mode === "extend";
  const { t } = words;
  const rest = group.deviceCount === 1 ? [] : [t(endsInS(group.name) ? "groups.deviceSheetRestEndingInS" : "groups.deviceSheetRest", { name: group.name })];
  if (target.kind === "block") {
    if (longer) return t("groups.deviceSheetBlockMore");
    return [t("groups.deviceSheetBlock"), ...rest, group.kind === "family" ? t("groups.deviceSheetBlockFamily") : t("groups.deviceSheetBlockThings")].join(" ");
  }
  if (target.kind === "unblock") {
    if (longer) return t("groups.deviceSheetUnblockMore");
    return [t("groups.deviceSheetUnblock"), ...rest, onlyTimes ? t("groups.deviceSheetLiftsAll") : t("groups.deviceSheetForAndUntil")].join(" ");
  }
  // More time for one rule reads as its group's does.
  if (longer) return groupRuleSheetBody(group, target.name, "extend", "unblock", words);
  return [t("groups.deviceSheetRule", { rule: target.name }), ...rest].join(" ");
}

/** A choice on the device's sheet (`deviceSheet`): its block, its unblock, or one rule lifted for it, or more time for any of them. */
export function applyDeviceSheet(
  mutate: Mutate,
  device: Device,
  group: Group,
  target: GroupPauseSheetTarget,
  request: PauseSheetRequest,
  timezone: string,
  now: Date = new Date(),
  words: Words,
): ReturnType<Mutate> {
  const path = devicePath(device.mac);
  const name = deviceName(device, words);
  const groupId = group.id;

  if (target.kind === "unblock") {
    if (request.kind === "extend") return mutate((send) => post(send, `${path}/extend`, { of: "unblock", minutes: request.minutes }), { groupId });
    const to = request.kind === "current" ? undefined : pauseUntil(request, now);
    // The first choice sends no time, but its notice names the one it showed.
    const ends = request.kind === "current" ? request.ends : to;
    return mutate((send) => post(send, `${path}/unblock`, to === undefined ? {} : { until: to }), {
      groupId,
      feedback: {
        notice: unblockedNotice(name, ends, timezone, words),
        // Undo can bring back its group's block and rules, but not a block of its own the unblock ended.
        ...(ownBlock(device, now) ? {} : { action: undoAction((send) => post(send, `${path}/resume`, { of: "unblock" }), words) }),
      },
    });
  }

  // Its own block, or each rule the sheet lifts for it.
  const targets = target.kind === "block" ? [{ of: "block" }] : target.ruleIds.map((ruleId) => ({ ruleId }));
  if (request.kind === "current") return Promise.resolve(undefined);
  if (request.kind === "extend") return mutate((send) => postEach(send, `${path}/extend`, targets.map((of) => ({ ...of, minutes: request.minutes }))), { groupId });
  const to = pauseUntil(request, now);
  const notice = target.kind === "block" ? blockedNotice(name, to, timezone, words) : ruleUnblockedNotice(target.name, name, to, timezone, words);
  return mutate((send) => (target.kind === "block" ? post(send, `${path}/block`, { until: to }) : postEach(send, `${path}/unblock`, target.ruleIds.map((ruleId) => ({ ruleId, until: to })))), {
    groupId,
    feedback: { notice, action: undoAction((send) => postEach(send, `${path}/resume`, targets), words) },
  });
}

/**
 * The device's button when it asks nothing (`deviceHeaderActions`): end its own block, end its
 * unblock, or put back one rule lifted for it. Given the rule's name, putting it back says so, and
 * Undo lifts it again until when it was lifted.
 */
export function runDeviceHeaderAction(
  mutate: Mutate,
  device: Device,
  run: "unblockNow" | "resume" | "resumeRule",
  ruleId: string | undefined,
  ruleName: string | undefined,
  now: Date = new Date(),
  words: Words,
): ReturnType<Mutate> {
  const path = devicePath(device.mac);
  const groupId = device.groupId ?? undefined;
  if (run === "unblockNow") return mutate((send) => post(send, `${path}/unblock`, {}), { groupId });
  if (run === "resume") return mutate((send) => post(send, `${path}/resume`, { of: "unblock" }), { groupId });
  if (!ruleId) return Promise.resolve(undefined);
  const lift = ownLift(device, ruleId, now);
  return mutate((send) => post(send, `${path}/resume`, { ruleId }), {
    groupId,
    ...(ruleName && lift
      ? {
          feedback: {
            notice: words.t("groups.noticeRuleBlockedAgain", { rule: capitalised(ruleName), name: deviceName(device, words) }),
            action: undoAction((send) => post(send, `${path}/unblock`, { ruleId, until: lift.until }), words),
          },
        }
      : {}),
  });
}

/** Each answers with the changed device and the change. */
function post(send: ApiRequest, path: string, body: object) {
  return send<{ device: Device; change: { changeId: string } }>(path, { method: "POST", body });
}

/** One verb with each body, one after the other: a device's dropdown names one rule, and each answer is the whole device. */
async function postEach(send: ApiRequest, path: string, bodies: object[]) {
  let last: unknown;
  for (const body of bodies) last = await post(send, path, body);
  return last;
}
