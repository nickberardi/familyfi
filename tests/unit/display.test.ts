import { afterEach, describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  bedtimeEndDays,
  cardNoteLine,
  cardStateLabel,
  daysLabel,
  deviceKindLabel,
  deviceIcon,
  formatClock,
  formatHhmm,
  nextClockOnDays,
  windowTimes,
} from "@/lib/display";
import type { InternetWindow } from "@/lib/rule-windows";
import type { Group } from "@/lib/types";

const TZ = "America/New_York";
const bedtime: InternetWindow = { name: "Bedtime", days: [1, 2, 3, 4, 5], start: "21:30", end: "06:45", ruleName: "Bedtime" };

function group(overrides: Partial<Group> = {}): Group {
  return {
    id: "g1",
    kind: "family",
    name: "Betsy",
    monogram: null,
    familyRole: "child",
    deviceCount: 4,
    suspension: { active: false, until: null, by: null },
    allowance: { active: false, until: null, by: null },
    internetRuleIds: ["r1"],
    dohOverrideUrl: null,
    access: "available",
    ...overrides,
  };
}

describe("schedule copy", () => {
  it("formats windows and their days", () => {
    expect(formatHhmm("21:30", ENGLISH)).toBe("9:30 PM");
    expect(windowTimes("21:30", "06:45", ENGLISH)).toBe("9:30 PM–6:45 AM");
    expect(daysLabel([5, 4, 3, 2, 1], ENGLISH)).toBe("Mon–Fri");
    expect(daysLabel([0, 1, 2, 3, 4, 5, 6], ENGLISH)).toBe("Every day");
    expect(daysLabel([0, 3], ENGLISH)).toBe("Sun, Wed");
  });

  it("names one internet window on the note line, counts several, or leaves the count alone", () => {
    expect(cardNoteLine(group(), [bedtime], undefined, undefined, undefined, ENGLISH)).toBe("4 devices · off 9:30 PM–6:45 AM, Bedtime");
    // A window without a name of its own goes by its rule's.
    expect(cardNoteLine(group(), [{ ...bedtime, name: " ", ruleName: "School nights" }], undefined, undefined, undefined, ENGLISH)).toBe("4 devices · off 9:30 PM–6:45 AM, School nights");
    expect(cardNoteLine(group({ deviceCount: 1 }), [bedtime, { ...bedtime, name: "Homework", start: "15:00", end: "18:00" }], undefined, undefined, undefined, ENGLISH)).toBe("1 device · 2 internet windows");
    expect(cardNoteLine(group({ internetRuleIds: [] }), [], undefined, undefined, undefined, ENGLISH)).toBe("4 devices");
    expect(cardNoteLine(group({ deviceCount: 0 }), [bedtime], undefined, undefined, undefined, ENGLISH)).toBe("No devices · assign one so its rules apply");
  });

  it("names the scope, the source and who in the state phrase", () => {
    const monday7pm = new Date("2026-09-14T19:00:00-04:00");
    const paused = group({ access: "paused", suspension: { active: true, until: "2026-09-14T20:00:00-04:00", by: { accountId: "a", name: "Nick" } } });
    expect(cardStateLabel(paused, [bedtime], TZ, monday7pm, ENGLISH)).toBe("All internet paused until 8:00 PM by Nick");
    expect(cardStateLabel(group(), [bedtime], TZ, monday7pm, ENGLISH)).toBe("Online · Bedtime at 9:30 PM");
    expect(cardStateLabel(group(), [bedtime], TZ, new Date("2026-09-14T22:00:00-04:00"), ENGLISH)).toBe("No internet · Bedtime until 6:45 AM");
    const allowed = group({ allowance: { active: true, until: "2026-09-15T06:45:00-04:00", by: { accountId: "a", name: "Nick" } } });
    expect(cardStateLabel(allowed, [bedtime], TZ, new Date("2026-09-14T22:00:00-04:00"), ENGLISH)).toBe("Online · allowed until 6:45 AM by Nick");
    expect(cardStateLabel(group({ internetRuleIds: [] }), [], TZ, monday7pm, ENGLISH)).toBe("Online · no internet rule");
    // Every kind of group says the same, and a rule that is switched off is not "no rule".
    expect(cardStateLabel(group({ kind: "family", familyRole: "adult", internetRuleIds: [] }), [], TZ, monday7pm, ENGLISH)).toBe("Online · no internet rule");
    expect(cardStateLabel(group({ internetRuleIds: ["r1"] }), [], TZ, monday7pm, ENGLISH)).toBe("Online · internet rule off");
    // An always-on internet rule has no end to name.
    const grounded = { name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "00:00", always: true, ruleName: "Grounded" };
    expect(cardStateLabel(group(), [grounded], TZ, monday7pm, ENGLISH)).toBe("No internet · Grounded · always");
    expect(cardNoteLine(group(), [grounded], undefined, undefined, undefined, ENGLISH)).toBe("4 devices · internet off always");
  });
});

describe("window ends", () => {
  it("maps overnight windows to the morning the off period ends", () => {
    expect([...bedtimeEndDays([1, 2, 3, 4, 5], "21:30", "06:45")].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6]);
  });

  it("finds the next clock time on selected days", () => {
    const hit = nextClockOnDays(TZ, [1], "21:30", new Date("2026-09-14T12:00:00-04:00"));
    expect(hit?.toISOString()).toBe(new Date("2026-09-14T21:30:00-04:00").toISOString());
  });
});

describe("device marks", () => {
  it("maps common hostnames to a kind and its glyph", () => {
    expect(deviceKindLabel("Abby's iPhone", ENGLISH)).toBe("Phone");
    expect(deviceIcon("Abby's iPhone")).toBe("device-mobile");
    expect(deviceKindLabel("Living Room Apple TV", ENGLISH)).toBe("TV");
    expect(deviceIcon("Living Room Apple TV")).toBe("television");
    expect(deviceIcon("Nick's MacBook")).toBe("laptop");
    expect(deviceIcon("Echo — kitchen")).toBe("speaker-high");
  });

  /* The table is ordered, and the order is the whole of how these two resolve. */
  it("reads an Apple TV as a television, not as a Mac", () => {
    expect(deviceKindLabel("Apple TV — playroom", ENGLISH)).toBe("TV");
    expect(deviceIcon("Apple TV — playroom")).toBe("television");
  });

  it("places the device names a household actually types", () => {
    expect(deviceKindLabel("Guest Laptop", ENGLISH)).toBe("Computer");
    expect(deviceKindLabel("Schoolroom Chromebook", ENGLISH)).toBe("Computer");
    expect(deviceKindLabel("EPSON ET-3830", ENGLISH)).toBe("Printer");
    expect(deviceKindLabel("Basement Sonos", ENGLISH)).toBe("Speaker");
    expect(deviceKindLabel("Playroom Xbox", ENGLISH)).toBe("Console");
    expect(deviceKindLabel("Living room AP", ENGLISH)).toBe("Network");
  });

  /*
   * An arrival we cannot place is the common case on the Devices page, and it must
   * not borrow another type's glyph: a wrong icon reads as a fact about the device.
   */
  it("falls back to the unknown glyph rather than guessing a type", () => {
    expect(deviceKindLabel("Unknown", ENGLISH)).toBe("Device");
    expect(deviceIcon("Unknown")).toBe("question");
    expect(deviceIcon(null)).toBe("question");
  });
});

describe("clock times", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Hermes, and some ICU versions, put a narrow no-break space (U+202F) or a no-break space
  // (U+00A0) before AM/PM; every client must still produce the plain space the display vectors pin.
  it.each([["narrow no-break space", "\u202f"], ["no-break space", "\u00a0"]])(
    "separates the time from AM/PM with a plain space when the runtime gives a %s",
    (_name, space) => {
      class RuntimeFormat extends Intl.DateTimeFormat {
        override format = () => `3:00${space}PM`;
      }
      vi.stubGlobal("Intl", Object.assign(Object.create(Intl), { DateTimeFormat: RuntimeFormat }));
      const clock = formatClock(new Date("2026-09-28T15:00:00-04:00"), TZ, ENGLISH);
      expect(clock).toBe("3:00 PM");
      expect(clock).toMatch(/^[\x20-\x7e]+$/);
    },
  );
});
