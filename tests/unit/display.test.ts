import { afterEach, describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  cardNoteLine,
  daysLabel,
  formatClock,
  formatHhmm,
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
