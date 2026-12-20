/**
 * Clock times in the household's time zone: "HH:MM" parsing, formatting an instant as a clock time,
 * and finding the next time a clock reading falls on given days. Shared by the display logic and the
 * rule windows, which both import it rather than each other.
 */

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/** The same days in full, for a sentence ("until Monday at 5:00 PM"). */
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const formatters = new WeakMap<Intl.DateTimeFormatOptions, Map<string, Intl.DateTimeFormat>>();

/**
 * An en-US formatter for `options` in `timeZone`, made once and reused. Building one costs far more
 * than formatting with it (on the phones' Hermes, each is a fresh ICU or NSDateFormatter set-up), and
 * the display logic formats per group and rule on every refresh. `options` must be a module constant:
 * formatters are kept per options object, then per time zone.
 */
export function zonedFormat(options: Intl.DateTimeFormatOptions, timeZone: string): Intl.DateTimeFormat {
  let byZone = formatters.get(options);
  if (!byZone) {
    byZone = new Map();
    formatters.set(options, byZone);
  }
  let formatter = byZone.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
    byZone.set(timeZone, formatter);
  }
  return formatter;
}

const CLOCK: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const PARTS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};

export function minutesFromHhmm(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * "3:00 PM", with a plain space before AM/PM. Hermes and some ICU versions put a narrow
 * no-break space (U+202F) or a no-break space (U+00A0) there; every platform must give the
 * same bytes, so the shared display vectors match and labels compare equal across clients.
 */
export function formatClock(date: Date, timezone: string): string {
  return zonedFormat(CLOCK, timezone)
    .format(date)
    .replace(/[  ]/g, " ");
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
  const parts = zonedFormat(PARTS, timeZone).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: WEEKDAYS.indexOf(get("weekday") as (typeof WEEKDAYS)[number]),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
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
