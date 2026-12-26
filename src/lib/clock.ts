/**
 * Clock times in the household's time zone: "HH:MM" parsing, writing a time in the language and
 * clock shown, and finding the next time a clock reading falls on given days. Shared by the display
 * logic and the rule windows, which both import it rather than each other.
 */
import { dateLocale } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";

const formatters = new WeakMap<Intl.DateTimeFormatOptions, Map<string, Intl.DateTimeFormat>>();

/**
 * A formatter for `options` in `timeZone`, in the language and on the clock of `words`, made once
 * and reused. Building one costs far more than formatting with it (on the phones' Hermes, each is a
 * fresh ICU or NSDateFormatter set-up), and the display logic formats per group and rule on every
 * refresh. `options` must be a module constant: formatters are kept per options object, then per
 * language, clock and time zone.
 */
export function zonedFormat(options: Intl.DateTimeFormatOptions, timeZone: string, words: Words = ENGLISH): Intl.DateTimeFormat {
  const locale = dateLocale(words);
  return cachedFormat(options, `${locale}|${words.hour12}|${timeZone}`, () => new Intl.DateTimeFormat(locale, { ...options, ...clockOptions(options, locale, words), timeZone }));
}

function clockOptions(options: Intl.DateTimeFormatOptions, locale: string, words: Words): Intl.DateTimeFormatOptions {
  if (options.hour === undefined || options.hourCycle !== undefined) return {};
  // "h23" rather than `hour12: false`, which some engines write midnight as 24:00 for.
  if (!words.hour12) return { hour: "2-digit", hourCycle: "h23" };
  return locale === "en-US" ? {} : { hourCycle: "h12" };
}

function cachedFormat(options: Intl.DateTimeFormatOptions, key: string, make: () => Intl.DateTimeFormat): Intl.DateTimeFormat {
  let kept = formatters.get(options);
  if (!kept) {
    kept = new Map();
    formatters.set(options, kept);
  }
  let formatter = kept.get(key);
  if (!formatter) {
    formatter = make();
    kept.set(key, formatter);
  }
  return formatter;
}

/** What `zonedParts` reads a clock with: always this format, whatever language is shown. */
const PARTS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};
const PARTS_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; // not shown: read back from PARTS

export function minutesFromHhmm(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

const padded = (value: number) => String(value).padStart(2, "0");

/** A time already split up: `twelve` with its AM or PM, or "07:05" on a 24-hour clock. */
function clockText(hour: number, minute: number, twelve: string, words: Words): string {
  if (!words.hour12) return `${padded(hour % 24)}:${padded(minute)}`;
  return words.t(hour >= 12 ? "time.pm" : "time.am", { time: twelve });
}

/** "3:00 PM" or "15:00", for a time of day. */
export function formatHourMinute(hour: number, minute: number, words: Words = ENGLISH): string {
  return clockText(hour, minute, `${hour % 12 || 12}:${padded(minute)}`, words);
}

/**
 * "3:00 PM" or "15:00". The words write it, not `Intl`: Hermes and some ICU versions put a no-break
 * space before AM/PM, and every platform must give the same bytes, so the shared display vectors
 * match and labels compare equal across clients.
 */
export function formatClock(date: Date, timezone: string, words: Words = ENGLISH): string {
  const { hour, minute } = zonedParts(date, timezone);
  return formatHourMinute(hour, minute, words);
}

/** "3 PM", "3:30 PM" or "15:00", for a rule's "15:00". */
export function formatHhmm(value: string, words: Words = ENGLISH): string {
  const minutes = minutesFromHhmm(value);
  if (minutes === null) return value;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return clockText(hour, minute, minute === 0 ? `${hour % 12 || 12}` : `${hour % 12 || 12}:${padded(minute)}`, words);
}

/** "3 PM", "3:30 PM" or "15:00", for the zone's clock at `date`. */
export function formatShortClock(date: Date, timeZone: string, words: Words = ENGLISH): string {
  const { hour, minute } = zonedParts(date, timeZone);
  return formatHhmm(`${padded(hour)}:${padded(minute)}`, words);
}

export function bedtimeEndDays(days: number[], start: string, end: string): number[] {
  const from = minutesFromHhmm(start);
  const to = minutesFromHhmm(end);
  if (from === null || to === null) return days;
  if (from < to) return days;
  return [...new Set(days.map((day) => (day + 1) % 7))];
}

export function nextClockOnDays(
  timezone: string,
  days: number[],
  hhmm: string,
  now: Date,
): Date | null {
  const minutes = minutesFromHhmm(hhmm);
  if (minutes === null || days.length === 0) return null;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const start = zonedParts(now, timezone);
  for (let offset = 0; offset < 8; offset++) {
    const wall = addCalendarDays(start.year, start.month, start.day, offset);
    // A fall-back hour happens twice; take the earliest reading still after `now`, not only the first.
    for (const instant of zonedWallTimesToUtc(timezone, wall.year, wall.month, wall.day, hour, minute)) {
      const seen = zonedParts(instant, timezone);
      if (days.includes(seen.weekday) && instant.getTime() > now.getTime()) return instant;
    }
  }
  return null;
}

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
};

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = cachedFormat(PARTS, timeZone, () => new Intl.DateTimeFormat("en-US", { ...PARTS, timeZone })).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: PARTS_WEEKDAYS.indexOf(get("weekday")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

/** Whether two instants fall on the same date in the zone. */
export function isSameDay(a: Date, b: Date, timeZone: string): boolean {
  const [one, other] = [zonedParts(a, timeZone), zonedParts(b, timeZone)];
  return one.year === other.year && one.month === other.month && one.day === other.day;
}

export function addCalendarDays(year: number, month: number, day: number, offset: number) {
  const utc = new Date(Date.UTC(year, month - 1, day + offset));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The instant the zone's clock reads the given time. The zone's offset is read on either
 * side of that time, so a day the clocks change is no different from any other. A time
 * that happens twice is its first occurrence; a time the clocks skip is read with the offset
 * from before the change, which moves it forward by the jump (02:30 becomes 03:30).
 * Callers that need the next reading after a moment (window ends, next starts) use
 * `nextClockOnDays`, which considers both occurrences of a repeated time.
 */
export function zonedWallTimeToUtc(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  return zonedWallTimesToUtc(timeZone, year, month, day, hour, minute)[0]!;
}

/** Every UTC instant when the zone's clock reads the given wall time that calendar day. */
function zonedWallTimesToUtc(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date[] {
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
  const candidates = [wall - DAY_MS, wall, wall + DAY_MS].map((probe) => wall - (wallClock(probe, timeZone) - probe));
  const exact = [...new Set(candidates.filter((instant) => wallClock(instant, timeZone) === wall))];
  // A skipped time: clocks skip forward, so the offset from before the change is the smallest and its reading the latest.
  if (exact.length === 0) return [new Date(Math.max(...candidates))];
  exact.sort((a, b) => a - b);
  return exact.map((instant) => new Date(instant));
}

/** The zone's clock reading at `instant`, as if that reading were UTC. */
function wallClock(instant: number, timeZone: string): number {
  const seen = zonedParts(new Date(instant), timeZone);
  return Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, 0);
}
