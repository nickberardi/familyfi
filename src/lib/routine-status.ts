import { listText, weekdayName } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { formatClock, nextClockOnDays, zonedFormat, zonedParts } from "./clock";
import type { MeRoutineReport } from "./me-protection";
import { routineStateAt, withoutExpired, type Routine, type RoutineOn, type RoutinePattern } from "./routine-pattern";
import { isWindowActive } from "./rule-windows";
import { screenTimeCopy } from "./screen-time-profiles";

/*
 * What reached a child's phone of their Screen Time routine, as a parent sees it on the child's
 * Screen Time card: quiet when it works, loud only when it fails (docs/design.md, Screen Time card).
 * Built from what the phone last reported (`MeRoutineReport`, Task 5) against when FamilyFi last sent
 * it a change (`routineSentAt`). Shared by the web and the FamilyFi app.
 */

export type RoutinePhoneStatus =
  /** The phone has the latest change; `on` is what it turns on now. `since` is when that started, no earlier than the change. */
  | { kind: "applied"; on: RoutineOn[]; since: string }
  /** FamilyFi sent a change at `since` that the phone has not reported yet. A line, never an alert. */
  | { kind: "pending"; since: string }
  /** Screen Time on the phone would not schedule these rules. */
  | { kind: "refused"; ruleIds: string[] }
  /** These profiles' picks match none of the phone's apps. */
  | { kind: "unmatched"; profileIds: string[] }
  /** FamilyFi Me was allowed in Screen Time as the child's own device, not through Family Sharing. */
  | { kind: "ownDevice" }
  /**
   * FamilyFi can't tell the phone of a change, so changes wait for the app to open and nothing is known past `since`,
   * when it last said it got the rules: FamilyFi Me's notifications are off on it, or the household's Alerts are off.
   */
  | { kind: "noNotices" | "alertsOff"; since: string };

const DAY_MS = 24 * 60 * 60_000;

/**
 * What a parent sees of one phone's routine, most urgent first: its own device, refused rules,
 * unmatched profiles, then one of: can't be told of changes, pending or applied. With the phone's
 * notifications or the household's Alerts off, FamilyFi records no send, so neither reads as applied. A phone that never reported (or
 * follows another house's rules) shows nothing. Applied when the report is no older than the last
 * send, compared in whole seconds (`appliedAt` is whole seconds); `timeZone` is the household's, and
 * `alertsOff` whether its Alerts are off.
 */
export function routinePhoneStatus(
  device: { routineSentAt: string | null; routineReport: MeRoutineReport | null },
  pattern: RoutinePattern,
  now: Date,
  timeZone: string,
  alertsOff = false,
): RoutinePhoneStatus[] {
  const report = device.routineReport;
  if (!report) return [];
  const statuses: RoutinePhoneStatus[] = [];
  if (report.authorization === "individual") statuses.push({ kind: "ownDevice" });
  const refused = refusedRoutines(report.refused, pattern).map((routine) => routine.ruleId);
  if (refused.length) statuses.push({ kind: "refused", ruleIds: refused });
  if (report.unmatched.length) statuses.push({ kind: "unmatched", profileIds: report.unmatched });
  if (report.notices !== "allowed" || alertsOff) return [...statuses, { kind: report.notices !== "allowed" ? "noNotices" : "alertsOff", since: report.appliedAt }];
  const appliedAt = Date.parse(report.appliedAt);
  const sentAt = device.routineSentAt ? Math.floor(Date.parse(device.routineSentAt) / 1000) * 1000 : null;
  if (sentAt !== null && appliedAt < sentAt) {
    statuses.push({ kind: "pending", since: device.routineSentAt! });
  } else {
    const on = routineStateAt(pattern, now, timeZone).on;
    statuses.push({ kind: "applied", on, since: new Date(Math.max(appliedAt, latestStart(pattern, on, now, timeZone))).toISOString() });
  }
  return statuses;
}

/**
 * The refused rules, in the order the Screen Time card warns about them: as the phone listed them,
 * once each, and only rules still in the routine (one deleted since has nothing to show). The
 * `me.routine` alert names the first of the newly refused. Both read the routine from
 * `routinePatternOf`, which decides its routines from what the card has too (a profile's counts and
 * settings, never its pick), so the rule the alert names is one the card warns about.
 */
export function refusedRoutines(ruleIds: string[], pattern: RoutinePattern): Routine[] {
  return [...new Set(ruleIds)].flatMap((id) => pattern.routines.filter((routine) => routine.ruleId === id));
}

/** When the latest of the rules on now started: the start of each one's window on now. Zero for one always on. */
function latestStart(pattern: RoutinePattern, on: RoutineOn[], now: Date, timeZone: string): number {
  let latest = 0;
  const dayAgo = new Date(now.getTime() - DAY_MS);
  for (const item of on) {
    if (item.kind !== "rule") continue;
    const routine = pattern.routines.find((candidate) => candidate.ruleId === item.ruleId);
    for (const window of routine?.windows ?? []) {
      if (!isWindowActive({ name: "", ...window }, now, timeZone)) continue;
      // A window on now started within the last day.
      const start = nextClockOnDays(timeZone, window.days, window.start, dayAgo);
      if (start && start.getTime() <= now.getTime()) latest = Math.max(latest, start.getTime());
    }
  }
  return latest;
}

/**
 * "Homework paused. Bedtime is still on.": a routine lifted now while another stays on, which the
 * child's phone keeps on. Null when nothing is lifted or nothing else is on.
 */
export function routineStillOnLine(pattern: RoutinePattern, now: Date, timeZone: string, words: Words): string | null {
  const current = withoutExpired(pattern, now).overrides;
  const lifted = pattern.routines.filter((routine) => current.some((override) => override.kind === "lift" && override.ruleId === routine.ruleId)).map((routine) => routine.name);
  const on = routineStateAt(pattern, now, timeZone).on.flatMap((item) => (item.kind === "rule" ? [item.name] : []));
  if (!lifted.length || !on.length) return null;
  return screenTimeCopy(words).routine.stillOn(listNames(lifted, words), listNames(on, words), new Set(on).size);
}

/** What the Screen Time card shows of the routine: warnings, quiet lines, and the profiles whose pick doesn't match. */
export type RoutineCardView = {
  alerts: { title: string; body: string; testID: string }[];
  lines: { text: string; testID: string }[];
  unmatched: string[];
};

/**
 * The card's view of the child's FamilyFi Me phones: each phone's statuses in words, then the
 * still-on line once, when some phone that reported can be told of a change. `child` is the child's name as the household shows it; a phone goes by its own name.
 */
export function routineCardView(input: {
  child: string;
  /** `pattern`, for a phone that does something apart from its group: the routine as that phone has it. */
  phones: { id: string; displayName: string; routineReport?: MeRoutineReport | null; routineSentAt?: string | null; pattern?: RoutinePattern }[];
  pattern: RoutinePattern;
  now: Date;
  timeZone: string;
  /** The household's Alerts are off in Settings, so FamilyFi tells no phone of a change. */
  alertsOff: boolean;
  words: Words;
}): RoutineCardView {
  const { child, pattern, now, timeZone, alertsOff, words } = input;
  const copy = screenTimeCopy(words).routine;
  const view: RoutineCardView = { alerts: [], lines: [], unmatched: [] };
  const nameOf = (ruleId: string) => pattern.routines.find((routine) => routine.ruleId === ruleId)?.name;
  let told = false;
  for (const phone of input.phones) {
    const statuses = routinePhoneStatus({ routineReport: phone.routineReport ?? null, routineSentAt: phone.routineSentAt ?? null }, phone.pattern ?? pattern, now, timeZone, alertsOff);
    const id = phone.id;
    for (const status of statuses) {
      switch (status.kind) {
        case "ownDevice":
          view.alerts.push({ title: copy.ownDeviceTitle(phone.displayName), body: copy.ownDeviceBody(child), testID: `routine-own-device-${id}` });
          break;
        case "refused":
          // One warning a rule, each in the approved words.
          for (const ruleId of status.ruleIds) {
            view.alerts.push({ title: copy.refusedTitle(nameOf(ruleId)!, phone.displayName), body: copy.refusedBody, testID: `routine-refused-${id}-${ruleId}` });
          }
          break;
        case "unmatched":
          for (const profileId of status.profileIds) if (!view.unmatched.includes(profileId)) view.unmatched.push(profileId);
          break;
        case "noNotices":
          view.lines.push({ text: copy.noNotices(phone.displayName, lastGot(status.since, now, timeZone, words), child), testID: `routine-no-notices-${id}` });
          break;
        case "alertsOff":
          view.lines.push({ text: copy.alertsOff(phone.displayName, lastGot(status.since, now, timeZone, words), child), testID: `routine-alerts-off-${id}` });
          break;
        case "pending":
          told = true;
          view.lines.push({ text: copy.pending(phone.displayName, formatClock(new Date(status.since), timeZone, words), child), testID: `routine-pending-${id}` });
          break;
        case "applied": {
          told = true;
          // The rules on, by name; a pause is the group's own and its card says so. Nothing on, no line.
          const names = status.on.flatMap((item) => (item.kind === "rule" ? [item.name] : []));
          if (names.length) view.lines.push({ text: copy.applied(phone.displayName, listNames(names, words), formatClock(new Date(status.since), timeZone, words)), testID: `routine-applied-${id}` });
          break;
        }
      }
    }
  }
  const stillOn = told ? routineStillOnLine(pattern, now, timeZone, words) : null;
  if (stillOn) view.lines.push({ text: stillOn, testID: "routine-still-on" });
  return view;
}

const MONTH_DAY: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" };

/** "at 4:29 PM" today, "yesterday at 4:29 PM", "on Monday at 4:29 PM" within the week, then "on December 12 at 4:29 PM". */
function lastGot(iso: string, now: Date, timeZone: string, words: Words): string {
  const then = new Date(iso);
  const day = (date: Date) => {
    const parts = zonedParts(date, timeZone);
    return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS;
  };
  const ago = day(now) - day(then);
  const time = formatClock(then, timeZone, words);
  if (ago <= 0) return words.t("child.routineGotToday", { time });
  if (ago === 1) return words.t("child.routineGotYesterday", { time });
  if (ago < 7) return words.t("child.routineGotWeekday", { day: weekdayName(zonedParts(then, timeZone).weekday, "long", words), time });
  return words.t("child.routineGotDate", { date: zonedFormat(MONTH_DAY, timeZone, words).format(then), time });
}

/** The rules by name, each name once. */
function listNames(names: string[], words: Words): string {
  return listText([...new Set(names)], words);
}
