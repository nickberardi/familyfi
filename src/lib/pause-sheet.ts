import { ENGLISH, type Words } from "@/i18n/words";
import { formatHourMinute } from "./clock";
import { formatClock, nextClockOnDays, relativeDayLabel } from "./display";
import type { BlockingRule, GroupLiftState } from "./group-actions";
import { isWindowActive, nextWindowStart, windowEndsAt, windowTitle, type InternetWindow } from "./rule-windows";
import type { Rule } from "./rules";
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

/** The note on the one option with no end time, which every sheet lists last. */
const NO_END_TIME = "no end time";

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

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/*
 * The pause sheet's copy and options as plain data, so familyfi-mobile's Apple Watch can port
 * them and `tests/fixtures/display-vectors.json` can pin them. A group's block (its pause) blocks
 * all internet on every device in the group, so the copy names that scope and the devices.
 */

export function pauseSheetTitle(group: Pick<Group, "name">, mode: PauseSheetMode): string {
  return mode === "extend" ? `Keep ${group.name} blocked longer?` : `Block all internet for ${group.name}?`;
}

/** `deviceNames` are the group's devices' known names; the first one names the devices. */
export function pauseSheetBody(group: Pick<Group, "kind" | "deviceCount">, mode: PauseSheetMode, deviceNames: string[] = []): string {
  if (mode === "extend") return "Every device stays offline for longer. Unblock brings internet back sooner.";
  const named = deviceNames.find((name) => name.trim())?.trim();
  const others = group.deviceCount - 1;
  const devices = named
    ? others > 0
      ? `${named} and ${others} other ${others === 1 ? "device" : "devices"} lose`
      : `${named} loses`
    : group.deviceCount === 1
      ? "Its 1 device loses"
      : group.deviceCount === 0
        ? "Devices you assign lose"
        : `All ${group.deviceCount} of its devices lose`;
  const outside = group.kind === "family" ? "Cellular data is not affected." : "The local network still works.";
  return `${devices} all internet. Category, app and website rules stay as they are. ${outside}`;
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
  words: Words = ENGLISH,
): PauseSheetOption[] {
  // Extend adds to a timed pause; an open-ended one has nothing to add to, so it re-pauses.
  const extending = mode === "extend" && group.suspension.active && Boolean(group.suspension.until);
  const from = extendFrom(extending ? group.suspension.until : null, now);
  const timed = (label: string, minutes: number): PauseSheetOption => ({
    label,
    note: `back at ${formatClock(new Date(from + minutes * 60_000), timezone, words)}`,
    request: extending ? { kind: "extend", minutes } : { kind: "pauseFor", minutes },
  });
  // Straight into the next internet window: offline until that window ends.
  const next = windows
    .map((window) => ({ window, start: nextWindowStart(window, now, timezone) }))
    .filter((item): item is { window: InternetWindow; start: Date } => item.start !== null)
    .sort((a, b) => a.start.getTime() - b.start.getTime())[0];
  const nextEnd = next ? windowEndsAt(next.window, next.start, timezone) : null;
  return [
    timed("For 30 minutes", 30),
    timed("For an hour", 60),
    ...(next && nextEnd
      ? [
          {
            label: `Until ${windowTitle(next.window)} ends`,
            note: `back at ${formatClock(nextEnd, timezone, words)}`,
            request: { kind: "pauseUntil", until: nextEnd.toISOString() } as const,
          },
        ]
      : []),
    { label: "Until I unblock", note: NO_END_TIME, request: { kind: "pauseUntil", until: null } },
  ];
}

/** A group's option for a custom choice: back at the end of the time chosen. */
export function pauseSheetCustom(group: Pick<Group, "suspension">, custom: CustomPause, mode: PauseSheetMode, timezone: string, now: Date, words: Words = ENGLISH): PauseSheetOption | null {
  const extending = mode === "extend" && group.suspension.active && Boolean(group.suspension.until);
  return customOption(custom, extending ? group.suspension.until : null, "back at", timezone, now, words);
}

/*
 * The same sheet for a rule. A rule pause lifts the rule for every group it covers, so the
 * copy says the rule stops blocking rather than that internet goes off.
 */

export function rulePauseSheetTitle(rule: Pick<Rule, "name">, mode: PauseSheetMode): string {
  return mode === "extend" ? `Keep ${rule.name} paused longer?` : `Pause ${rule.name}?`;
}

export function rulePauseSheetBody(rule: Pick<Rule, "groupIds" | "scope"> & Partial<Pick<Rule, "builtIn">>, mode: PauseSheetMode): string {
  if (mode === "extend") return "The rule stays lifted for longer. Resume brings it back sooner.";
  if (rule.builtIn === "quarantine") return "Unassigned devices can reach the internet until it ends. Rules and pauses on groups stay as they are.";
  if (rule.builtIn === "dns") {
    return rule.scope === "network"
      ? "Everything on its networks can use any DNS server until it ends. Other rules, and any pause on a group, stay as they are."
      : "The groups it covers can use any DNS server until it ends. Their rules and pauses stay as they are.";
  }
  const covered =
    rule.scope === "network"
      ? "everything on its networks"
      : (rule.groupIds ?? []).length === 1
        ? "the group it covers"
        : `all ${(rule.groupIds ?? []).length} groups it covers`;
  return `The rule stops blocking for ${covered}. Other rules, and any pause on a group, stay as they are.`;
}

/** A lift for 30 minutes or an hour, or that much more time on one that lasts until `until`. */
export function timedLiftOptions(until: string | null, extending: boolean, timezone: string, now: Date, words: Words = ENGLISH): PauseSheetOption[] {
  const from = extendFrom(extending ? until : null, now);
  return [30, 60].map((minutes) => ({
    label: customPauseLabel({ kind: "for", minutes }, words),
    note: `blocks again at ${formatClock(new Date(from + minutes * 60_000), timezone, words)}`,
    request: extending ? { kind: "extend", minutes } : { kind: "pauseFor", minutes },
  }));
}

export function rulePauseSheetOptions(
  rule: Pick<Rule, "pause">,
  windows: InternetWindow[],
  mode: PauseSheetMode,
  timezone: string,
  now: Date,
  wording?: "unblock",
  words: Words = ENGLISH,
): PauseSheetOption[] {
  const extending = mode === "extend" && rule.pause.active && Boolean(rule.pause.until);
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
            label: `Until ${windowTitle(last.window)} ends`,
            note: `blocks again at ${formatClock(last.end!, timezone, words)}`,
            request: { kind: "pauseUntil", until: last.end!.toISOString() } as const,
          },
        ]
      : []),
    // Worded as an unblock, the card's button that ends it is Block (or Block <rule> again in its dropdown).
    { label: wording === "unblock" ? "Until I block it again" : "Until I resume", note: NO_END_TIME, request: { kind: "pauseUntil", until: null } },
  ];
}

/** A rule's option for a custom choice: blocks again at the end of the time chosen. */
export function rulePauseSheetCustom(rule: Pick<Rule, "pause">, custom: CustomPause, mode: PauseSheetMode, timezone: string, now: Date, words: Words = ENGLISH): PauseSheetOption | null {
  const extending = mode === "extend" && rule.pause.active && Boolean(rule.pause.until);
  return customOption(custom, extending ? rule.pause.until : null, "blocks again at", timezone, now, words);
}

/*
 * A group's unblock: whatever blocks it now stops, for this group alone. Its first choice lifts
 * each rule blocking now until that rule's windows end; For… and Until… lift every rule the group
 * has for the time chosen. Neither lifts an always-on category, app or website rule
 * (`standingRule`). `blocking` is `rulesToUnblock`, longest first.
 */

export function unblockSheetTitle(group: Pick<Group, "name">, mode: PauseSheetMode): string {
  return mode === "extend" ? `Keep ${group.name} unblocked longer?` : `Unblock ${group.name}?`;
}

export function unblockSheetBody(group: Pick<Group, "name" | "suspension">, blocking: Pick<BlockingRule, "name">[], mode: PauseSheetMode): string {
  if (mode === "extend") return "Its rules stay lifted for longer. Resume brings them back sooner.";
  const what = blocking.length ? listNames(blocking.map((rule) => rule.name)) : "its rules";
  const lifts = group.suspension.active ? `Ends the block and lifts ${what}` : `Lifts ${what}`;
  return `${lifts} for ${group.name} only. For… and Until… lift every rule ${group.name} has for that time, except ones that always block a category, app or website. The rules stay as they are for everyone else.`;
}

export function unblockSheetOptions(
  unblock: GroupLiftState | null,
  blocking: Pick<BlockingRule, "name" | "until">[],
  mode: PauseSheetMode,
  timezone: string,
  now: Date,
  words: Words = ENGLISH,
): PauseSheetOption[] {
  if (mode === "extend") return timedLiftOptions(unblock?.until ?? null, true, timezone, now, words);
  if (blocking.length === 0) return [];
  const last = blocking.some((rule) => rule.until === null) ? null : blocking[0]!.until;
  return [
    {
      label: last ? `Until ${formatClock(new Date(last), timezone, words)}` : "Until I resume",
      note: last === null ? NO_END_TIME : blocking.length === 1 ? `when ${blocking[0]!.name} ends` : "when these end",
      request: { kind: "current" },
    },
  ];
}

/** An unblock's option for a custom choice: its rules block again at the end of the time chosen. */
export function unblockSheetCustom(unblock: GroupLiftState | null, custom: CustomPause, mode: PauseSheetMode, timezone: string, now: Date, words: Words = ENGLISH): PauseSheetOption | null {
  return customOption(custom, mode === "extend" ? (unblock?.until ?? null) : null, "blocks again at", timezone, now, words);
}

/*
 * A rule area's pause under a group: the rule stops blocking this group alone, and is unchanged
 * for everyone else. Its choices are a rule's (`rulePauseSheetOptions`), from the group's lift.
 */

/** A rule's sheet for one group; from the card's dropdown it reads as an unblock (`wording`), on the group's page as a pause. */
export function groupRuleSheetTitle(group: Pick<Group, "name">, name: string, mode: PauseSheetMode, wording?: "unblock"): string {
  if (mode === "extend") return `Keep ${name} ${wording === "unblock" ? "unblocked" : "paused"} for ${group.name} longer?`;
  return wording === "unblock" ? `Unblock ${name} for ${group.name}?` : `Pause ${name} for ${group.name}?`;
}

export function groupRuleSheetBody(group: Pick<Group, "name">, name: string, mode: PauseSheetMode, wording?: "unblock"): string {
  if (mode === "extend") {
    return wording === "unblock" ? `${name} stays unblocked for longer. Block brings it back sooner.` : "The rule stays lifted for longer. Resume brings it back sooner.";
  }
  return `${name} stops blocking ${group.name}. Other groups, and the rule itself, stay as they are.`;
}

function listNames(items: string[]): string {
  const unique = [...new Set(items)];
  return unique.length <= 1 ? (unique[0] ?? "") : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

/** "For 45 minutes", "For an hour", "For 2 hours 30 minutes", "Until 9:00 PM". */
export function customPauseLabel(custom: CustomPause, words: Words = ENGLISH): string {
  if (custom.kind === "until") {
    return `Until ${formatHourMinute(Number(custom.clock.slice(0, 2)), Number(custom.clock.slice(3, 5)), words)}`;
  }
  if (custom.minutes === 60) return "For an hour";
  const hours = Math.floor(custom.minutes / 60);
  const minutes = custom.minutes % 60;
  const parts = [
    ...(hours ? [`${hours} ${hours === 1 ? "hour" : "hours"}`] : []),
    ...(minutes ? [`${minutes} ${minutes === 1 ? "minute" : "minutes"}`] : []),
  ];
  return `For ${parts.join(" ")}`;
}

/** Whether a choice has no end time, as only a group's or a rule's can. */
export function noEndTime(option: PauseSheetOption): boolean {
  return option.note === NO_END_TIME;
}

/**
 * The sheet's choices with the custom ones: the last custom choice first, unless a quick option
 * already says the same, then the quick options with For… and Until… before Until I resume.
 */
export function withCustomChoices(options: PauseSheetOption[], recent: PauseSheetOption | null): PauseSheetChoice[] {
  // The option with no end time comes last on every sheet: Pause's and Block's, and Unblock's
  // "Until I resume" when a rule blocking now has no end of its own.
  const open = options.filter(noEndTime);
  const ended = options.filter((option) => !noEndTime(option));
  const lead = recent && !options.some((option) => option.label === recent.label) ? [recent] : [];
  return [
    ...lead,
    ...ended,
    { label: "For…", note: "choose how long", picker: "for" },
    { label: "Until…", note: "choose a time", picker: "until" },
    ...open,
  ];
}

/** An answer to a child's ask for a time of the parent's own (`askSheetCustom`): the rule is lifted until then. */
export function askSheetCustomOption(custom: CustomPause, timezone: string, now: Date, words: Words = ENGLISH): PauseSheetOption | null {
  return customOption(custom, null, "until", timezone, now, words);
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
function customOption(custom: CustomPause, extendingUntil: string | null, notePrefix: string, timezone: string, now: Date, words: Words): PauseSheetOption | null {
  const from = extendFrom(extendingUntil, now);
  const label = customPauseLabel(custom, words);
  if (custom.kind === "for") {
    if (!Number.isInteger(custom.minutes) || custom.minutes < 1) return null;
    return {
      label,
      note: `${notePrefix} ${formatClock(new Date(from + custom.minutes * 60_000), timezone, words)}`,
      request: extendingUntil ? { kind: "extend", minutes: custom.minutes } : { kind: "pauseFor", minutes: custom.minutes },
    };
  }
  if (!CLOCK.test(custom.clock)) return null;
  const end = nextClockOnDays(timezone, [0, 1, 2, 3, 4, 5, 6], custom.clock, new Date(from));
  if (!end) return null;
  return {
    label,
    note: relativeDayLabel(end, timezone, now, words),
    request: extendingUntil
      ? { kind: "extend", minutes: Math.ceil((end.getTime() - from) / 60_000) }
      : { kind: "pauseUntil", until: end.toISOString() },
  };
}
