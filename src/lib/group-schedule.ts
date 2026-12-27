import { isEnglish } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { TimelineBand } from "./day-timeline";
import { daysLabel, formatClock, windowTimes } from "./display";
import { groupRuleActions, rulesBlockingGroup, type GroupRuleActionSpec } from "./group-actions";
import { isWindowActive, localWeekday, windowDayBands, windowTitle, type InternetWindow } from "./rule-windows";
import { groupLift, groupScopedRules, ruleInternetWindows, rulePaused, type Rule } from "./rules";
import type { Group } from "./types";

/*
 * A group's schedule, as its card and its details page show it: every scheduled rule that applies
 * to it on one 24-hour bar, and a list of what is scheduled, including the rules that block always. The card lists today's windows in time order;
 * the details page lists each rule once with its Pause or Resume, since a pause lifts a whole rule
 * for the group, never one window of it. Internet rules keep the accent blue; every other rule
 * takes the next of the schedule colours (`tone`), in the order the group's rules were made.
 */

/** How many schedule colours there are: `--ff-schedule-1-*` to `--ff-schedule-5-*`. */
export const SCHEDULE_TONES = 5;

/** A rule on a group's schedule: its own name, never the categories or apps inside it, and its colour (null: the internet's blue). */
export type ScheduleRule = { rule: Rule; title: string; tone: number | null };

/** One window today, on the card's list. */
export type ScheduleWindowRow = {
  key: string;
  ruleId: string;
  tone: number | null;
  /** The window's name for an internet rule ("Overnight"); the rule's own name otherwise ("Streaming TV"). */
  title: string;
  /** "no internet 10 PM–7 AM", "blocked 4 PM–6 PM". */
  detail: string;
  /** "Now" while it blocks the group, how it is lifted while it is, else null. */
  state: string | null;
  live: boolean;
};

/** One rule, on the details page's list, with what its button does for the group. */
export type ScheduleRuleRow = {
  ruleId: string;
  tone: number | null;
  title: string;
  /** Its windows: "Dinner 6 PM–8 PM, Overnight 10 PM–7 AM", with the days when not every day. */
  times: string;
  state: string | null;
  live: boolean;
  action: GroupRuleActionSpec | null;
  more: GroupRuleActionSpec | null;
};

/** The group's own rules that are on, oldest first, each with its title and colour. */
export function groupScheduleRules(group: Pick<Group, "id">, rules: Rule[]): ScheduleRule[] {
  let next = 0;
  return groupScopedRules(rules, group.id)
    .filter((rule) => rule.enabled && rule.builtIn === null)
    .map((rule) => ({ rule, title: rule.name, tone: rule.kind === "internet" ? null : next++ % SCHEDULE_TONES }));
}

/** How a rule is lifted for the group now, in words, as its row says it and after the rule's name on the bar, or null when it is not. */
function liftLabel(group: Pick<Group, "id">, rule: Rule, timezone: string, now: Date, words: Words): { row: string; band: string } | null {
  const { t } = words;
  const forAll = rulePaused(rule, now);
  const own = forAll ? null : groupLift(rule, group.id, now);
  if (!forAll && !own) return null;
  const until = own ? own.until : rule.pause.until;
  if (until) {
    const time = formatClock(new Date(until), timezone, words);
    // The bar's line is in lower case throughout in English, "9:00 pm" too.
    const lower = isEnglish(words) ? time.toLowerCase() : time;
    if (forAll) return { row: t("groups.schedulePausedForAllUntil", { time }), band: t("groups.bandPausedForAllUntil", { time: lower }) };
    if (own?.kind === "allow") return { row: t("groups.scheduleUnblockedUntil", { time }), band: t("groups.factUnblockedUntil", { time: lower }) };
    return { row: t("groups.schedulePausedUntil", { time }), band: t("groups.bandPausedUntil", { time: lower }) };
  }
  if (forAll) return { row: t("groups.schedulePausedForAll"), band: t("groups.bandPausedForAll") };
  if (own?.kind === "allow") return { row: t("groups.scheduleUnblocked"), band: t("groups.factUnblocked") };
  return { row: t("groups.schedulePaused"), band: t("groups.bandPaused") };
}

/**
 * Today's schedule for the group: its bands on the bar, and its windows today in the order they
 * start. A rule that blocks always is listed, but not drawn on the bar. A rule that is lifted for
 * the group now draws faintly and says how in its rows.
 */
export function groupScheduleToday(
  group: Pick<Group, "id" | "suspension">,
  rules: Rule[],
  timezone: string,
  now: Date,
  words: Words,
): { bands: TimelineBand[]; rows: ScheduleWindowRow[] } {
  const { t } = words;
  const weekday = localWeekday(now, timezone);
  const blocking = new Set(rulesBlockingGroup(group, rules, timezone, now).map((item) => item.ruleId));
  const bands: TimelineBand[] = [];
  const rows: (ScheduleWindowRow & { start: number })[] = [];
  for (const { rule, title, tone } of groupScheduleRules(group, rules)) {
    const internet = rule.kind === "internet";
    const lifted = liftLabel(group, rule, timezone, now, words);
    ruleInternetWindows(rule).forEach((window, index) => {
      const today = windowDayBands(window, weekday);
      if (today.length === 0) return;
      const name = internet ? windowTitle(window) : title;
      // The bar shows scheduled windows only: a rule that blocks all day, every day, is listed but not drawn.
      for (const band of rule.mode === "always" ? [] : today) {
        bands.push({
          kind: internet ? "window" : "category",
          from: band.from,
          to: band.to,
          label: internet ? name : t("groups.bandRuleBlocked", { rule: title }),
          source: [t("groups.bandRule", { rule: rule.name }), ...(lifted ? [lifted.band] : [])].join(" · "),
          ...(tone === null ? {} : { tone }),
          ...(lifted ? { dim: true } : {}),
        });
      }
      const live = !lifted && blocking.has(rule.id) && isWindowActive(window, now, timezone);
      rows.push({
        key: `${rule.id}:${index}`,
        ruleId: rule.id,
        tone,
        title: name,
        detail: windowDetail(window, internet, words),
        state: lifted?.row ?? (live ? words.t("groups.nextNow") : null),
        live,
        start: window.always ? 0 : startMinutes(window),
      });
    });
  }
  rows.sort((a, b) => a.start - b.start);
  return { bands, rows: rows.map((row) => ({ key: row.key, ruleId: row.ruleId, tone: row.tone, title: row.title, detail: row.detail, state: row.state, live: row.live })) };
}

/** Every rule on the group's schedule, once each, with its Pause or Resume for the group. */
export function groupScheduleRuleRows(
  group: Group,
  rules: Rule[],
  timezone: string,
  now: Date,
  words: Words,
): ScheduleRuleRow[] {
  const blocking = new Set(rulesBlockingGroup(group, rules, timezone, now).map((item) => item.ruleId));
  return groupScheduleRules(group, rules).map(({ rule, title, tone }) => {
    const lifted = liftLabel(group, rule, timezone, now, words);
    const live = !lifted && blocking.has(rule.id);
    const { action, more } = groupRuleActions(group, [rule], now, words);
    const windows = ruleInternetWindows(rule);
    // A window named like its rule ("Homework" in Homework) says nothing its title does not.
    const span = (window: InternetWindow) => {
      const name = window.name.trim();
      const times = window.always ? words.t("groups.scheduleAllDay") : windowTimes(window.start, window.end, words);
      return name && name !== rule.name.trim() ? words.t("groups.scheduleWindowTimes", { window: name, times }) : times;
    };
    const times = windows.map(span).join(", ");
    const days = windows.flatMap((window) => window.days);
    // A rule on all seven days says only its times.
    const everyDay = rule.mode === "always" || new Set(days).size === 7;
    return {
      ruleId: rule.id,
      tone,
      title,
      times: everyDay ? times : `${times} · ${daysLabel(days, words)}`,
      state: lifted?.row ?? (live ? words.t("groups.nextNow") : null),
      live,
      action,
      more,
    };
  });
}

/** "no internet 10 PM–7 AM", "blocked all day". */
function windowDetail(window: InternetWindow, internet: boolean, words: Words): string {
  const { t } = words;
  if (window.always) return internet ? t("groups.scheduleNoInternetAllDay") : t("groups.scheduleBlockedAllDay");
  const times = windowTimes(window.start, window.end, words);
  return internet ? t("groups.scheduleNoInternet", { times }) : t("groups.scheduleBlocked", { times });
}

function startMinutes(window: InternetWindow): number {
  const [hours, minutes] = window.start.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}
