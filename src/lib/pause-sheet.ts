import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { formatHourMinute, zonedParts } from "./clock";
import { formatClock, nextClockOnDays, relativeDayLabel } from "./display";
import type { BlockingRule, GroupLiftState } from "./group-actions";
import { minutesText } from "./lengths";
import { isWindowActive, nextWindowStart, windowEndsAt, windowTitle, type InternetWindow } from "./rule-windows";
import { ruleName, type Rule } from "./rules";
import type { Group } from "./types";

export type PauseSheetMode = "pause" | "extend";

/**
 * What an option does when tapped. `pauseFor` is resolved against the clock at the
 * tap, not when the sheet opened, so a sheet left open still pauses for the full time.
 */
export type PauseSheetRequest =
  | { kind: "pauseFor"; minutes: number }
  /**
   * An unblock's first choice: lift what blocks now until it ends, each rule its own end. On one
   * device's sheet `ends` is the time the choice names, for its notice; it is never sent.
   */
  | { kind: "current"; ends?: string }
  | { kind: "pauseUntil"; until: string | null }
  | { kind: "extend"; minutes: number };

export type PauseSheetOption = { label: string; note: string; request: PauseSheetRequest };

/**
 * A time someone chose with For… or Until…. An `until` keeps the time of day ("HH:MM", household
 * time), so the same choice offered again tomorrow still means that time.
 */
export type CustomPause = { kind: "for"; minutes: number } | { kind: "until"; clock: string };

/** For… and Until…: open a picker rather than pause at once. */
export type PauseSheetPicker = { label: string; note: string; picker: CustomPause["kind"] };

export type PauseSheetChoice = PauseSheetOption | PauseSheetPicker;

/** Where each client keeps the last custom choice, one per device. */
export const RECENT_CUSTOM_PAUSE_KEY = "familyfi.pause.recent";

/** Longest For… choice a picker offers: a day. Longer pauses are Until I resume. */
export const CUSTOM_PAUSE_MAX_MINUTES = 24 * 60;

/** The time of day an instant is in the household, as a custom choice keeps it. */
function clockOf(at: Date, timezone: string): string {
  const { hour, minute } = zonedParts(at, timezone);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/*
 * The pause sheet's copy and options as plain data, so familyfi-mobile's Apple Watch can port
 * them and `tests/fixtures/display-vectors.json` can pin them. A group's block (its pause) blocks
 * all internet on every device in the group, so the copy names that scope and the devices.
 */

export function pauseSheetTitle({ name }: Pick<Group, "name">, mode: PauseSheetMode, { t }: Words): string {
  return mode === "extend" ? t("groups.blockSheetTitleMore", { name }) : t("groups.blockSheetTitle", { name });
}

/** `deviceNames` are the group's devices' known names; the first one names the devices. */
export function pauseSheetBody(group: Pick<Group, "kind" | "deviceCount">, mode: PauseSheetMode, deviceNames: string[] = [], { t }: Words): string {
  if (mode === "extend") return t("groups.blockSheetBodyMore");
  const { deviceCount } = group;
  const device = deviceNames.find((name) => name.trim())?.trim();
  const others = deviceCount - 1;
  const devices = device
    ? others > 0
      ? t("groups.blockSheetOthers", { device, count: others })
      : t("groups.blockSheetOne", { device })
    : deviceCount === 0
      ? t("groups.blockSheetNone")
      : t("groups.blockSheetAll", { count: deviceCount });
  return `${devices} ${group.kind === "family" ? t("groups.blockSheetFamily") : t("groups.blockSheetThings")}`;
}

/**
 * Where a timed choice counts from: extending adds to the pause's end while it is still ahead, as
 * the server does (`extendSuspensionUntil` in `schedule.ts`); anything else starts now.
 */
function extendFrom(until: string | null, now: Date): number {
  const end = until ? Date.parse(until) : NaN;
  return end > now.getTime() ? end : now.getTime();
}

export function pauseSheetOptions(
  group: Pick<Group, "suspension">,
  windows: InternetWindow[],
  mode: PauseSheetMode,
  timezone: string,
  now: Date,
  words: Words,
): PauseSheetOption[] {
  const { t } = words;
  // Extend adds to a timed pause; an open-ended one has nothing to add to, so it re-pauses.
  const extending = mode === "extend" && group.suspension.active && Boolean(group.suspension.until);
  const from = extendFrom(extending ? group.suspension.until : null, now);
  const clock = (at: number | Date) => ({ time: formatClock(new Date(at), timezone, words) });
  const timed = (minutes: number): PauseSheetOption => ({
    label: customPauseLabel({ kind: "for", minutes }, words),
    note: t("groups.sheetNoteBackAt", clock(from + minutes * 60_000)),
    request: extending ? { kind: "extend", minutes } : { kind: "pauseFor", minutes },
  });
  // Straight into the next internet window: offline until that window ends.
  const next = windows
    .map((window) => ({ window, start: nextWindowStart(window, now, timezone) }))
    .filter((item): item is { window: InternetWindow; start: Date } => item.start !== null)
    .sort((a, b) => a.start.getTime() - b.start.getTime())[0];
  const nextEnd = next ? windowEndsAt(next.window, next.start, timezone) : null;
  return [
    timed(30),
    timed(60),
    ...(next && nextEnd
      ? [
          {
            label: t("groups.sheetUntilEnds", { name: windowTitle(next.window) }),
            note: t("groups.sheetNoteBackAt", clock(nextEnd)),
            request: { kind: "pauseUntil", until: nextEnd.toISOString() } as const,
          },
        ]
      : []),
    { label: t("groups.sheetUntilUnblock"), note: t("groups.sheetNoEndTime"), request: { kind: "pauseUntil", until: null } },
  ];
}

/** A group's option for a custom choice: back at the end of the time chosen. */
export function pauseSheetCustom(group: Pick<Group, "suspension">, custom: CustomPause, mode: PauseSheetMode, timezone: string, now: Date, words: Words): PauseSheetOption | null {
  const extending = mode === "extend" && group.suspension.active && Boolean(group.suspension.until);
  return customOption(custom, extending ? group.suspension.until : null, "groups.sheetNoteBackAt", timezone, now, words);
}

/*
 * The same sheet for a rule. A rule pause lifts the rule for every group it covers, so the
 * copy says the rule stops blocking rather than that internet goes off.
 */

export function rulePauseSheetTitle(rule: Pick<Rule, "name"> & Partial<Pick<Rule, "builtIn">>, mode: PauseSheetMode, words: Words): string {
  return words.t(mode === "extend" ? "groups.ruleSheetTitleMore" : "groups.ruleSheetTitle", { rule: ruleName(rule, words) });
}

export function rulePauseSheetBody(rule: Pick<Rule, "groupIds" | "scope"> & Partial<Pick<Rule, "builtIn">>, mode: PauseSheetMode, { t }: Words): string {
  if (mode === "extend") return t("groups.ruleSheetBodyMore");
  if (rule.builtIn === "quarantine") return t("groups.ruleSheetQuarantine");
  if (rule.builtIn === "dns") return rule.scope === "network" ? t("groups.ruleSheetDnsNetworks") : t("groups.ruleSheetDnsGroups");
  if (rule.scope === "network") return t("groups.ruleSheetNetworks");
  const count = (rule.groupIds ?? []).length;
  return count === 1 ? t("groups.ruleSheetGroup") : t("groups.ruleSheetGroups", { count });
}

/** A lift for 30 minutes or an hour, or that much more time on one that lasts until `until`. */
export function timedLiftOptions(until: string | null, extending: boolean, timezone: string, now: Date, words: Words): PauseSheetOption[] {
  const from = extendFrom(extending ? until : null, now);
  return [30, 60].map((minutes) => ({
    label: customPauseLabel({ kind: "for", minutes }, words),
    note: words.t("groups.sheetNoteBlocksAgainAt", { time: formatClock(new Date(from + minutes * 60_000), timezone, words) }),
    request: extending ? { kind: "extend", minutes } : { kind: "pauseFor", minutes },
  }));
}

export function rulePauseSheetOptions(
  rule: Pick<Rule, "pause">,
  windows: InternetWindow[],
  mode: PauseSheetMode,
  timezone: string,
  now: Date,
  wording: "unblock" | undefined,
  words: Words,
): PauseSheetOption[] {
  const { t } = words;
  const extending = mode === "extend" && rule.pause.active && Boolean(rule.pause.until);
  const clock = (at: number | Date) => ({ time: formatClock(new Date(at), timezone, words) });
  // A window is blocking now: lift the rule until the last active one ends.
  const active = windows
    .filter((window) => isWindowActive(window, now, timezone))
    .map((window) => ({ window, end: windowEndsAt(window, now, timezone) }));
  const last = active.some((item) => item.end === null)
    ? null
    : active.reduce<(typeof active)[number] | null>((latest, item) => (!latest || item.end!.getTime() > latest.end!.getTime() ? item : latest), null);
  return [
    ...timedLiftOptions(rule.pause.until, extending, timezone, now, words),
    ...(last
      ? [
          {
            label: t("groups.sheetUntilEnds", { name: windowTitle(last.window) }),
            note: t("groups.sheetNoteBlocksAgainAt", clock(last.end!)),
            request: { kind: "pauseUntil", until: last.end!.toISOString() } as const,
          },
        ]
      : []),
    // Worded as an unblock, the card's button that ends it is Block (or Block <rule> again in its dropdown).
    { label: wording === "unblock" ? t("groups.sheetUntilBlockAgain") : t("groups.sheetUntilResume"), note: t("groups.sheetNoEndTime"), request: { kind: "pauseUntil", until: null } },
  ];
}

/** A rule's option for a custom choice: blocks again at the end of the time chosen. */
export function rulePauseSheetCustom(rule: Pick<Rule, "pause">, custom: CustomPause, mode: PauseSheetMode, timezone: string, now: Date, words: Words): PauseSheetOption | null {
  const extending = mode === "extend" && rule.pause.active && Boolean(rule.pause.until);
  return customOption(custom, extending ? rule.pause.until : null, "groups.sheetNoteBlocksAgainAt", timezone, now, words);
}

/*
 * A group's unblock: whatever blocks it now stops, for this group alone. Its first choice lifts
 * each rule blocking now until that rule's windows end; For… and Until… lift every rule the group
 * has for the time chosen. Neither lifts an always-on category, app or website rule
 * (`standingRule`). `blocking` is `rulesToUnblock`, longest first.
 */

export function unblockSheetTitle({ name }: Pick<Group, "name">, mode: PauseSheetMode, { t }: Words): string {
  return mode === "extend" ? t("groups.unblockSheetTitleMore", { name }) : t("groups.unblockSheetTitle", { name });
}

export function unblockSheetBody(group: Pick<Group, "name" | "suspension">, blocking: Pick<BlockingRule, "name">[], mode: PauseSheetMode, words: Words): string {
  const { t } = words;
  if (mode === "extend") return t("groups.unblockSheetBodyMore");
  const { name } = group;
  const rules = blocking.length ? listText([...new Set(blocking.map((rule) => rule.name))], words) : null;
  const lifts = group.suspension.active
    ? rules === null
      ? t("groups.unblockSheetEndsAndLiftsAll", { name })
      : t("groups.unblockSheetEndsAndLifts", { rules, name })
    : rules === null
      ? t("groups.unblockSheetLiftsAll", { name })
      : t("groups.unblockSheetLifts", { rules, name });
  return `${lifts} ${t("groups.unblockSheetRest", { name })}`;
}

export function unblockSheetOptions(
  unblock: GroupLiftState | null,
  blocking: Pick<BlockingRule, "name" | "until">[],
  mode: PauseSheetMode,
  timezone: string,
  now: Date,
  words: Words,
): PauseSheetOption[] {
  if (mode === "extend") return timedLiftOptions(unblock?.until ?? null, true, timezone, now, words);
  const { t } = words;
  if (blocking.length === 0) return [];
  const last = blocking.some((rule) => rule.until === null) ? null : blocking[0]!.until;
  const first: PauseSheetOption = {
    label: last ? t("groups.sheetUntilTime", { time: formatClock(new Date(last), timezone, words) }) : t("groups.sheetUntilResume"),
    note: last === null ? t("groups.sheetNoEndTime") : blocking.length === 1 ? t("groups.sheetWhenEnds", { rule: blocking[0]!.name }) : t("groups.sheetWhenTheseEnd"),
    request: { kind: "current" },
  };
  return [offering(first, last ? { kind: "until", clock: clockOf(new Date(last), timezone) } : "noEnd")];
}

/** An unblock's option for a custom choice: its rules block again at the end of the time chosen. */
export function unblockSheetCustom(unblock: GroupLiftState | null, custom: CustomPause, mode: PauseSheetMode, timezone: string, now: Date, words: Words): PauseSheetOption | null {
  return customOption(custom, mode === "extend" ? (unblock?.until ?? null) : null, "groups.sheetNoteBlocksAgainAt", timezone, now, words);
}

/*
 * A rule area's pause under a group: the rule stops blocking this group alone, and is unchanged
 * for everyone else. Its choices are a rule's (`rulePauseSheetOptions`), from the group's lift.
 */

/** A rule's sheet for one group; from the card's dropdown it reads as an unblock (`wording`), on the group's page as a pause. */
export function groupRuleSheetTitle(group: Pick<Group, "name">, name: string, mode: PauseSheetMode, wording: "unblock" | undefined, { t }: Words): string {
  const values = { rule: name, name: group.name };
  if (mode === "extend") return wording === "unblock" ? t("groups.groupRuleSheetTitleUnblockMore", values) : t("groups.groupRuleSheetTitlePauseMore", values);
  return wording === "unblock" ? t("groups.groupRuleSheetTitleUnblock", values) : t("groups.groupRuleSheetTitlePause", values);
}

export function groupRuleSheetBody(group: Pick<Group, "name">, name: string, mode: PauseSheetMode, wording: "unblock" | undefined, { t }: Words): string {
  if (mode === "extend") return wording === "unblock" ? t("groups.groupRuleSheetBodyUnblockMore", { rule: name }) : t("groups.ruleSheetBodyMore");
  return t("groups.groupRuleSheetBody", { rule: name, name: group.name });
}

/** "For 45 minutes", "For an hour", "For 2 hours 30 minutes", "Until 9:00 PM". */
export function customPauseLabel(custom: CustomPause, words: Words): string {
  const { t } = words;
  if (custom.kind === "until") {
    return t("groups.sheetUntilTime", { time: formatHourMinute(Number(custom.clock.slice(0, 2)), Number(custom.clock.slice(3, 5)), words) });
  }
  return custom.minutes === 60 ? t("waits.forHour") : t("waits.for", { length: minutesText(custom.minutes, words) });
}

/** What an option offers where its request alone doesn't tell (`offering`). */
const offers = new WeakMap<object, CustomPause | "noEnd">();

/** The option, kept as offering that length, time of day or no end time: see `choiceOf`. */
export function offering<Option extends object>(option: Option, choice: CustomPause | "noEnd"): Option {
  offers.set(option, choice);
  return option;
}

/**
 * What an option offers, as a code: a length, a time of day, or no end time. Its words change with the
 * language, so nothing is told by them. Null for one that is none of these ("Until Bedtime ends").
 */
function choiceOf(option: { request: unknown }): CustomPause | "noEnd" | null {
  const known = offers.get(option);
  if (known) return known;
  const request = option.request as Partial<PauseSheetRequest>;
  if (request.kind === "pauseFor" || request.kind === "extend") return { kind: "for", minutes: request.minutes! };
  return request.kind === "pauseUntil" && request.until === null ? "noEnd" : null;
}

/** Whether an option offers the time of a custom choice: the last one, or a quick option that is the same. */
export function offersCustomPause(option: { request: unknown }, custom: CustomPause): boolean {
  const choice = choiceOf(option);
  if (choice === null || choice === "noEnd") return false;
  return choice.kind === "for" ? custom.kind === "for" && choice.minutes === custom.minutes : custom.kind === "until" && choice.clock === custom.clock;
}

/** The option with another request, and another note if given, still offering what it did. */
export function withRequest(option: PauseSheetOption, request: PauseSheetRequest, note: string = option.note): PauseSheetOption {
  const choice = choiceOf(option);
  const next = { ...option, note, request };
  return choice ? offering(next, choice) : next;
}

/** Whether a choice has no end time, as only a group's or a rule's can. */
export function noEndTime(option: PauseSheetOption): boolean {
  return choiceOf(option) === "noEnd";
}

/**
 * The sheet's choices with the custom ones: the last custom choice first, unless a quick option
 * already says the same, then the quick options with For… and Until… before Until I resume.
 */
export function withCustomChoices(options: PauseSheetOption[], recent: PauseSheetOption | null, { t }: Words): PauseSheetChoice[] {
  // The option with no end time comes last on every sheet: Pause's and Block's, and Unblock's
  // "Until I resume" when a rule blocking now has no end of its own.
  const open = options.filter(noEndTime);
  const ended = options.filter((option) => !noEndTime(option));
  const last = recent && choiceOf(recent);
  const repeated = last !== null && last !== "noEnd" && options.some((option) => offersCustomPause(option, last));
  const lead = recent && !repeated ? [recent] : [];
  return [
    ...lead,
    ...ended,
    { label: t("groups.sheetFor"), note: t("groups.sheetForNote"), picker: "for" },
    { label: t("groups.sheetUntil"), note: t("groups.sheetUntilNote"), picker: "until" },
    ...open,
  ];
}

/** An answer to a child's ask for a time of the parent's own (`askSheetCustom`): the rule is lifted until then. */
export function askSheetCustomOption(custom: CustomPause, timezone: string, now: Date, words: Words): PauseSheetOption | null {
  return customOption(custom, null, "groups.sheetNoteUntil", timezone, now, words);
}

/** The custom choice a device kept, or null when it kept none or kept something unreadable. */
export function parseCustomPause(stored: string | null): CustomPause | null {
  if (!stored) return null;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { kind, minutes, clock } = value as Record<string, unknown>;
  if (kind === "for" && Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= CUSTOM_PAUSE_MAX_MINUTES) {
    return { kind, minutes: minutes as number };
  }
  if (kind === "until" && typeof clock === "string" && CLOCK.test(clock)) {
    return { kind, clock };
  }
  return null;
}

/**
 * A custom choice as an option. Extending counts from the pause's end, as the quick options do, so
 * Until… adds the minutes from that end to the next time the clock reads the chosen time; anything
 * else starts now. Null when the choice is not a time (an unreadable clock or no minutes).
 */
function customOption(
  custom: CustomPause,
  extendingUntil: string | null,
  note: "groups.sheetNoteBackAt" | "groups.sheetNoteBlocksAgainAt" | "groups.sheetNoteUntil",
  timezone: string,
  now: Date,
  words: Words,
): PauseSheetOption | null {
  const from = extendFrom(extendingUntil, now);
  const label = customPauseLabel(custom, words);
  if (custom.kind === "for") {
    if (!Number.isInteger(custom.minutes) || custom.minutes < 1) return null;
    return {
      label,
      note: words.t(note, { time: formatClock(new Date(from + custom.minutes * 60_000), timezone, words) }),
      request: extendingUntil ? { kind: "extend", minutes: custom.minutes } : { kind: "pauseFor", minutes: custom.minutes },
    };
  }
  if (!CLOCK.test(custom.clock)) return null;
  const end = nextClockOnDays(timezone, [0, 1, 2, 3, 4, 5, 6], custom.clock, new Date(from));
  if (!end) return null;
  const option: PauseSheetOption = {
    label,
    note: relativeDayLabel(end, timezone, now, words),
    request: extendingUntil
      ? { kind: "extend", minutes: Math.ceil((end.getTime() - from) / 60_000) }
      : { kind: "pauseUntil", until: end.toISOString() },
  };
  return offering(option, custom);
}
