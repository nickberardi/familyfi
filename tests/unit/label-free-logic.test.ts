import { describe, expect, it, vi } from "vitest";
import { windowSign } from "@/lib/ask-alert";
import { deviceKind } from "@/lib/display";
import { groupScheduleRuleRows } from "@/lib/group-schedule";
import { NAV, navGroupBadge, navItems, SETUP_NAV_ITEM } from "@/lib/nav";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { httpsOrigin } from "@/server/connection";

// The days' words as another language would write them: no logic may read them.
vi.mock("@/lib/display", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/display")>()), daysLabel: () => "Jeden Tag" }));

/** Logic reads codes, so that the words a family reads can be translated without changing what FamilyFi does. */
describe("logic reads codes, not labels", () => {
  it("names a device's kind by a code", () => {
    expect(deviceKind("Kids iPad")).toBe("tablet");
    expect(deviceKind("Living Room Apple TV")).toBe("tv");
    expect(deviceKind("Basement Sonos")).toBe("speaker");
    expect(deviceKind(null)).toBe("unknown");
  });

  it("picks a window's sign from one place", () => {
    expect(windowSign("Bedtime")).toBe("moon");
    expect(windowSign("Homework time")).toBe("book");
    expect(windowSign("Dinner")).toBeNull();
    // A family's own window name is never a property of the table.
    expect(windowSign("constructor")).toBeNull();
  });

  it("knows a navigation group by its id", () => {
    expect(NAV.map((group) => group.id)).toEqual(["household", "network", "pairing", "system"]);
    expect(navItems("household", { setupSteps: 2 })[0]).toBe(SETUP_NAV_ITEM);
    expect(navGroupBadge("household", { unassignedCount: 0, familyNeedsDevices: 1, syncFailed: false, checkupProblems: 0, setupSteps: 2 })).toEqual({ total: 3, tone: "paused" });
  });

  it("leaves a seven-day window's days out, however they are worded", () => {
    const group = { id: "g1", kind: "family", name: "Sam", suspension: { active: false, until: null, by: null }, allowance: { active: false, until: null, by: null }, internetRuleIds: [] } as unknown as Group;
    const rule = (days: number[]) =>
      ({
        id: "r1", name: "Video", kind: "category", scope: "group", groupIds: ["g1"], enabled: true, builtIn: null, mode: "scheduled",
        pause: { active: false, until: null, kind: "pause", by: null }, groupPauses: [],
        windows: [{ id: "w1", name: "", days, start: "16:00", end: "18:00" }],
      }) as unknown as Rule;
    const times = (days: number[]) => groupScheduleRuleRows(group, [rule(days)], "America/New_York", new Date("2026-12-25T12:00:00Z"))[0]!.times;
    expect(times([0, 1, 2, 3, 4, 5, 6])).toBe("4 PM–6 PM");
    expect(times([1, 2, 3])).toBe("4 PM–6 PM · Jeden Tag");
  });

  it("marks an address that is not an HTTPS origin with a code", () => {
    for (const value of ["not a url", "http://familyfi.lan", "https://familyfi.lan/path"]) {
      expect(() => httpsOrigin(value)).toThrowError(expect.objectContaining({ code: "not_https_origin" }));
    }
  });
});
