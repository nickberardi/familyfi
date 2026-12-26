import { weekdayName } from "@/i18n/format";
import type { PlainKey, Words } from "@/i18n/words";
import { addCalendarDays, bedtimeEndDays, formatClock, formatHhmm, isSameDay, minutesFromHhmm, nextClockOnDays, zonedParts } from "./clock";
import { ownBlock, ownLift, ownUnblock } from "./device-overrides";
import type { DeviceStatus } from "./device-actions";
import type { IconName } from "./icons";
import { internetState, windowTitle, type InternetWindow } from "./rule-windows";
import type { Device, Group } from "./types";

// The clock helpers live in ./clock; every client still finds them here.
export { bedtimeEndDays, formatClock, formatHhmm, minutesFromHhmm, nextClockOnDays };

/*
 * Display copy and state shared by every surface. familyfi-mobile imports this module, its
 * Apple Watch (native Swift) ports it, and `tests/fixtures/display-vectors.json` holds the cases
 * all must pass. So nothing
 * here reads the wall clock or the server's time zone: a function that needs the time
 * takes `now` and the household `timezone` from its caller.
 */

export function localNowPercent(timezone: string, now: Date): string {
  const parts = zonedParts(now, timezone);
  return `${(((parts.hour * 60 + parts.minute) / 1440) * 100).toFixed(3)}%`;
}

export function roleLabel(role: string | null, words: Words): string {
  if (role === "child") return words.t("groups.roleChild");
  if (role === "teen") return words.t("groups.roleTeen");
  if (role === "adult") return words.t("groups.roleAdult");
  return "";
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
  return letters || "•";
}

/**
 * Device types, as one ordered table.
 *
 * The word and the glyph answer the same question — what is this thing — so they are
 * declared together and matched once. Two lists would drift, and a laptop drawn as a
 * phone reads as a fact about the device rather than a styling slip.
 *
 * Matching is on the hostname UniFi reports, which is whatever the household named it,
 * so this is a best guess and the order matters: "Apple TV" is a television before it
 * is a Mac. A hostname we cannot place is `Device` with the question glyph — the shape
 * of "not yet known", which is exactly what a new arrival is. Never guess a type from
 * nothing; a wrong icon is worse than an honest blank.
 */
export type DeviceKind = "tv" | "phone" | "tablet" | "watch" | "computer" | "speaker" | "printer" | "console" | "network" | "unknown";

const DEVICE_KINDS: readonly { match: RegExp; kind: DeviceKind; label: PlainKey; icon: IconName }[] = [
  { match: /\bapple ?tv\b|\btv\b|roku|chromecast|firestick|\bvizio\b/, kind: "tv", label: "devices.kindTv", icon: "television" },
  { match: /iphone|pixel|galaxy|\bphone\b/, kind: "phone", label: "devices.kindPhone", icon: "device-mobile" },
  { match: /ipad|tablet|kindle|\bfire hd\b/, kind: "tablet", label: "devices.kindTablet", icon: "device-tablet" },
  { match: /watch/, kind: "watch", label: "devices.kindWatch", icon: "watch" },
  {
    match: /macbook|imac|\bmac\b|laptop|chromebook|thinkpad|surface|desktop|\bpc\b/,
    kind: "computer", label: "devices.kindComputer",
    icon: "laptop",
  },
  {
    match: /echo|homepod|sonos|speaker|airpods|\bhifi\b/,
    kind: "speaker", label: "devices.kindSpeaker",
    icon: "speaker-high",
  },
  { match: /printer|epson|officejet|laserjet|\bbrother\b/, kind: "printer", label: "devices.kindPrinter", icon: "printer" },
  {
    match: /playstation|\bps[45]\b|xbox|nintendo/,
    kind: "console", label: "devices.kindConsole",
    icon: "game-controller",
  },
  {
    match: /router|gateway|firewalla|access point|\bap\b|unifi|\budm\b/,
    kind: "network", label: "devices.kindNetwork",
    icon: "network",
  },
];

function matchDevice(hostname: string | null): { kind: DeviceKind; label: PlainKey; icon: IconName } {
  const name = (hostname ?? "").toLowerCase();
  return (
    DEVICE_KINDS.find((entry) => entry.match.test(name)) ?? {
      kind: "unknown",
      label: "devices.kindUnknown",
      icon: "question" as const,
    }
  );
}

/** What code asks about a device; `deviceKindLabel` is only what a family reads. */
export function deviceKind(hostname: string | null): DeviceKind {
  return matchDevice(hostname).kind;
}

export function deviceKindLabel(hostname: string | null, words: Words): string {
  return words.t(matchDevice(hostname).label);
}

export function deviceIcon(hostname: string | null): IconName {
  return matchDevice(hostname).icon;
}

/** "Every day", "Mon–Fri", "Weekends", or the days listed, for the days a window starts on. */
export function daysLabel(days: number[], words: Words): string {
  const unique = [...new Set(days)].sort((a, b) => a - b);
  const key = unique.join();
  const name = (day: number) => weekdayName(day, "short", words);
  const range = (from: number, to: number) => words.t("time.range", { from: name(from), to: name(to) });
  if (key === "0,1,2,3,4,5,6") return words.t("time.everyDay");
  if (key === "1,2,3,4,5") return range(1, 5);
  if (key === "0,1,2,3,4") return range(0, 4);
  if (key === "0,6") return words.t("time.weekends");
  if (key === "5,6") return range(5, 6);
  return unique.filter((day) => day >= 0 && day <= 6).map(name).join(", ");
}

/** "9:30 PM–6:45 AM". */
export function windowTimes(start: string, end: string, words: Words): string {
  return words.t("time.range", { from: formatHhmm(start, words), to: formatHhmm(end, words) });
}

/**
 * The line under a card's name: its devices, then its one internet window by its times and name
 * ("off 9 PM–7 AM, School nights"), or how many it has. The window's name is kept as typed, since
 * it may be a person's name. With the household's `devices` and `now`, it also counts the group's devices
 * that differ from it ("5 devices, 1 blocked, 2 unblocked"); `badgeOf` is what each of them shows
 * (`deviceStatus`), so one lifted from its group's pause but blocked by something since is not counted.
 */
export function cardNoteLine(group: Group, windows: InternetWindow[], devices: Device[] | undefined, now: Date | undefined, badgeOf: BadgeOf | undefined, words: Words): string {
  const { t } = words;
  if (group.deviceCount === 0 && (group.internetRuleIds.length > 0 || group.suspension.active)) return t("groups.noteNoDevices");
  const count = [t("devices.count", { count: group.deviceCount }), ...(devices && now ? devicesApart(group, devices, now, badgeOf, words) : [])].join(", ");
  // The status line says when there is no internet rule, so the device line is just the count.
  if (windows.length === 0) return count;
  if (windows.some((window) => window.always)) return `${count} · ${t("groups.noteOffAlways")}`;
  const only = windows.length === 1 ? windows[0] : undefined;
  if (only) return `${count} · ${t("groups.noteOffWindow", { times: windowTimes(only.start, only.end, words), window: windowTitle(only) })}`;
  return `${count} · ${t("groups.noteWindows", { count: windows.length })}`;
}

/** The badge a device shows. */
type BadgeOf = (device: Device) => DeviceStatus["badge"];

/**
 * "1 blocked" and "2 unblocked": the group's devices blocked on their own, and those that read Unblocked
 * by a lift of their own, of everything or of its Block button default. Another single rule lifted for
 * a device is not counted. Without `badgeOf` every such lift counts.
 */
function devicesApart(group: Group, devices: Device[], now: Date, badgeOf: BadgeOf | undefined, { t }: Words): string[] {
  const own = devices.filter((device) => device.groupId === group.id);
  const blocked = own.filter((device) => ownBlock(device, now));
  const lifted = own.filter((device) => !ownBlock(device, now) && (ownUnblock(device, now) || ownLift(device, group.blockButtonRuleId, now)));
  const unblocked = badgeOf ? lifted.filter((device) => badgeOf(device) === "unblocked") : lifted;
  return [
    ...(blocked.length ? [t("groups.noteBlocked", { count: blocked.length })] : []),
    ...(unblocked.length ? [t("groups.noteUnblocked", { count: unblocked.length })] : []),
  ];
}

/**
 * What the group's internet is doing now, naming the scope and its source: a pause
 * (and who paused), the window blocking it, an allowance, or the next window.
 */
export function cardStateLabel(group: Group, windows: InternetWindow[], timezone: string, now: Date, words: Words): string {
  return cardState(group, windows, timezone, now, words).label;
}

/**
 * `cardStateLabel`, with the fact in it, which a card's line shows without the state's words before
 * it: "allowed until 9:00 PM". The fact is "" when the state says it all.
 */
export function cardState(
  group: Group,
  windows: InternetWindow[],
  timezone: string,
  now: Date,
  words: Words,
): { label: string; fact: string } {
  const { t } = words;
  const internet = internetState(group, windows, now, timezone);
  const clock = (at: string) => formatClock(new Date(at), timezone, words);
  const online = (fact: string) => ({ label: onlineLabel(fact, words), fact });
  switch (internet.state) {
    case "paused": {
      const { until, by } = internet;
      if (until) {
        const time = clock(until);
        return { label: by ? t("groups.statePausedUntilBy", { time, name: by.name }) : t("groups.statePausedUntil", { time }), fact: "" };
      }
      return { label: by ? t("groups.statePausedBy", { name: by.name }) : t("groups.statePaused"), fact: "" };
    }
    case "blocked": {
      const fact = windowFact(internet.window, internet.until, timezone, words);
      return { label: `${t("groups.stateNoInternet")} · ${fact}`, fact };
    }
    case "allowed": {
      const { until, by } = internet;
      if (until) {
        const time = clock(until);
        return online(by ? t("groups.factAllowedUntilBy", { time, name: by.name }) : t("groups.factAllowedUntil", { time }));
      }
      return online(by ? t("groups.factAllowedBy", { name: by.name }) : t("groups.factAllowed"));
    }
    case "online":
      return online(internet.next ? t("groups.factNextAt", { window: internet.next.window, time: clock(internet.next.at) }) : "");
    case "no_rule":
      // The same words for every kind of group; a rule that exists but is off is not "no rule".
      return online(group.internetRuleIds.length === 0 ? t("groups.factNoRule") : t("groups.factRuleOff"));
    default:
      return online("");
  }
}

/** "Online · no internet rule", or "Online" with no fact to add. */
export function onlineLabel(fact: string, words: Words): string {
  const state = words.t("groups.stateOnline");
  return fact ? `${state} · ${fact}` : state;
}

/** "Bedtime until 7:00 AM", or "Bedtime · always" for a window with no end. */
export function windowFact(window: string, until: string | null, timezone: string, words: Words): string {
  return until
    ? words.t("groups.factWindowUntil", { window, time: formatClock(new Date(until), timezone, words) })
    : words.t("groups.factWindowAlways", { window });
}

/**
 * "today" / "tomorrow" / a weekday name, for a scheduled instant relative to `now` —
 * both compared as calendar dates in the household timezone, since a UTC-day boundary
 * can fall in the middle of a local day.
 */
export function relativeDayLabel(instant: Date, timezone: string, now: Date, words: Words): string {
  if (isSameDay(instant, now, timezone)) return words.t("time.today");
  const today = zonedParts(now, timezone);
  const target = zonedParts(instant, timezone);
  const tomorrow = addCalendarDays(today.year, today.month, today.day, 1);
  if (tomorrow.year === target.year && tomorrow.month === target.month && tomorrow.day === target.day) {
    return words.t("time.tomorrow");
  }
  return weekdayName(target.weekday, "short", words);
}

