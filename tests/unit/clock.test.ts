import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { formatClock, zonedFormat, zonedParts, zonedWallTimeToUtc } from "@/lib/clock";

/**
 * Wall-clock times on the days clocks change. Each expected instant was read from the
 * system tz database (`TZ=<zone> date -d <instant>`), not worked out by hand.
 */
const NEW_YORK = "America/New_York";
const at = (iso: string) => new Date(iso).toISOString();

describe("zonedWallTimeToUtc", () => {
  it.each([
    ["the day New York springs forward", NEW_YORK, [2026, 3, 8, 3, 0], "2026-03-08T07:00:00Z"], // 03:00 EDT
    ["the day New York falls back", NEW_YORK, [2026, 11, 1, 3, 0], "2026-11-01T08:00:00Z"], // 03:00 EST
    ["the evening New York sprang forward", NEW_YORK, [2026, 3, 8, 21, 30], "2026-03-09T01:30:00Z"], // 21:30 EDT
    ["the day London springs forward", "Europe/London", [2026, 3, 29, 3, 0], "2026-03-29T02:00:00Z"], // 03:00 BST
    ["the day Sydney springs forward", "Australia/Sydney", [2026, 10, 4, 3, 30], "2026-10-03T16:30:00Z"], // 03:30 AEDT
  ] as const)("reads a clock time on %s", (_day, zone, [year, month, day, hour, minute], expected) => {
    expect(zonedWallTimeToUtc(zone, year, month, day, hour, minute).toISOString()).toBe(at(expected));
  });

  it("takes the first of a time that happens twice", () => {
    expect(zonedWallTimeToUtc(NEW_YORK, 2026, 11, 1, 1, 30).toISOString()).toBe(at("2026-11-01T05:30:00Z")); // 01:30 EDT
    expect(zonedWallTimeToUtc("Australia/Lord_Howe", 2026, 4, 5, 1, 45).toISOString()).toBe(at("2026-04-04T14:45:00Z")); // 01:45 +11
  });

  it("moves a time the clocks skip forward by the jump", () => {
    expect(zonedWallTimeToUtc(NEW_YORK, 2026, 3, 8, 2, 30).toISOString()).toBe(at("2026-03-08T07:30:00Z")); // 03:30 EDT
    expect(zonedWallTimeToUtc("Australia/Lord_Howe", 2026, 10, 4, 2, 15).toISOString()).toBe(at("2026-10-03T15:45:00Z")); // 02:45 +11
  });
});

describe("zonedFormat", () => {
  const OPTIONS: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

  it("makes one formatter per options and time zone, and reuses it", () => {
    const first = zonedFormat(OPTIONS, "America/New_York", ENGLISH);
    expect(zonedFormat(OPTIONS, "America/New_York", ENGLISH)).toBe(first);
    expect(zonedFormat(OPTIONS, "Europe/London", ENGLISH)).not.toBe(first);
    expect(zonedFormat({ ...OPTIONS }, "America/New_York", ENGLISH)).not.toBe(first);
  });

  it("formats as a formatter made afresh does", () => {
    const at = new Date("2026-01-15T07:30:00Z");
    for (const zone of ["America/New_York", "Pacific/Kiritimati", "Asia/Kolkata"]) {
      expect(zonedFormat(OPTIONS, zone, ENGLISH).format(at)).toBe(new Intl.DateTimeFormat("en-US", { ...OPTIONS, timeZone: zone }).format(at));
    }
    expect(formatClock(at, "America/New_York", ENGLISH)).toBe("2:30 AM");
    expect(zonedParts(at, "America/New_York")).toEqual({ year: 2026, month: 1, day: 15, weekday: 4, hour: 2, minute: 30 });
  });

  it("refuses an unknown time zone every time, keeping nothing", () => {
    expect(() => zonedFormat(OPTIONS, "Not/AZone", ENGLISH)).toThrow(RangeError);
    expect(() => zonedFormat(OPTIONS, "Not/AZone", ENGLISH)).toThrow(RangeError);
  });
});
