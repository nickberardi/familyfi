import { describe, expect, it } from "vitest";
import { zonedWallTimeToUtc } from "@/lib/clock";
import { edgeSchedule, EDGE_GRACE_MS, windowEdges } from "@/server/filters/translate";
import type { FilterEntry } from "@/server/filters/plugin";

const TZ = "America/New_York";
const at = (day: number, hour: number, minute = 0) => zonedWallTimeToUtc(TZ, 2027, 1, day, hour, minute);
const evening = { kind: "window" as const, days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00", timezone: TZ };
const overnight = { kind: "window" as const, days: [5], start: "22:00", end: "07:00", timezone: TZ };
const entry = (schedule: FilterEntry["schedule"], key = "e1") => ({ key, schedule }) as FilterEntry;
const noWindows = { policy: { schedule: false, state: false } };

describe("window edges", () => {
  it("lists each start and end in the range, oldest first", () => {
    expect(windowEdges(evening, at(12, 17), at(13, 19))).toEqual([at(12, 18), at(12, 20), at(13, 18)]);
  });
  it("ends an overnight window the next morning, only on its days", () => {
    // 2027-01-15 is a Friday.
    expect(windowEdges(overnight, at(14, 0), at(17, 0))).toEqual([at(15, 22), at(16, 7)]);
  });
});

describe("edge syncs for a plugin that can't hold windows", () => {
  it("asks nothing of a plugin that holds windows, nor for always-on entries", () => {
    expect(edgeSchedule([entry(evening)], { policy: { schedule: true, state: true } }, at(12, 17), null)).toEqual({ next: null, missed: [] });
    expect(edgeSchedule([entry({ kind: "always" } as FilterEntry["schedule"])], noWindows, at(12, 17), null)).toEqual({ next: null, missed: [] });
  });
  it("asks for a pass at the soonest next edge", () => {
    expect(edgeSchedule([entry(evening), entry(overnight, "e2")], noWindows, at(12, 19), at(12, 18, 59)).next).toEqual(at(12, 20));
  });
  it("reports edges that went by with no pass, and none inside the grace", () => {
    const back = edgeSchedule([entry(evening)], noWindows, at(13, 9), at(12, 17));
    expect(back.missed).toEqual([{ entryKey: "e1", at: at(12, 18) }, { entryKey: "e1", at: at(12, 20) }]);
    expect(edgeSchedule([entry(evening)], noWindows, new Date(at(12, 18).getTime() + EDGE_GRACE_MS - 1), at(12, 17)).missed).toEqual([]);
  });
});

describe("a missed edge shared by several entries", () => {
  it("is reported once", () => {
    const back = edgeSchedule([entry(evening, "kids"), entry(evening, "teens")], noWindows, at(12, 21), at(12, 19));
    expect(back.missed).toEqual([{ entryKey: "kids", at: at(12, 20) }]);
  });
});
