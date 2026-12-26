import { describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { windowSign } from "@/lib/ask-alert";
import { deviceHeaderActions } from "@/lib/device-actions";
import { deviceKind } from "@/lib/display";
import { groupHeaderActions, unblocks } from "@/lib/group-actions";
import { askSheetOptions } from "@/lib/group-ask";
import { groupCardStatus } from "@/lib/group-card-status";
import { groupScheduleRuleRows } from "@/lib/group-schedule";
import { collapsedNavGroups, NAV, navGroupBadge, navItems, SETUP_NAV_ITEM } from "@/lib/nav";
import type { Rule } from "@/lib/rules";
import { existingSuggestedRules, suggestedRuleId } from "@/lib/setup";
import type { Device, Group } from "@/lib/types";
import { httpsOrigin } from "@/server/connection";
import { categories } from "../helpers/filter-values";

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
        id: "r1", name: "Video", kind: "filter", filterValues: categories(4), scope: "group", groupIds: ["g1"], enabled: true, builtIn: null, mode: "scheduled",
        pause: { active: false, until: null, kind: "pause", by: null }, groupPauses: [],
        windows: [{ id: "w1", name: "", days, start: "16:00", end: "18:00" }],
      }) as unknown as Rule;
    const times = (days: number[]) => groupScheduleRuleRows(group, [rule(days)], "America/New_York", new Date("2026-12-25T12:00:00Z"), ENGLISH)[0]!.times;
    expect(times([0, 1, 2, 3, 4, 5, 6])).toBe("4 PM–6 PM");
    expect(times([1, 2, 3])).toBe("4 PM–6 PM · Jeden Tag");
  });

  it("tells an Unblock by what it runs, whatever a family named a rule", () => {
    const zone = "America/New_York";
    const now = new Date("2026-12-25T12:00:00Z");
    const open = { id: "g1", kind: "family", name: "Sam", suspension: { active: false, until: null, by: null }, allowance: { active: false, until: null, by: null }, internetRuleIds: [] } as unknown as Group;
    const paused = { ...open, suspension: { active: true, until: null, by: null } } as Group;
    const named = {
      id: "r1", name: "Unblock", kind: "filter", filterValues: categories(4), scope: "group", groupIds: ["g1"], enabled: true, builtIn: null, mode: "scheduled",
      pause: { active: false, until: null, kind: "pause", by: null }, groupPauses: [], windows: [],
    } as unknown as Rule;
    expect(unblocks(groupHeaderActions(paused, [], zone, now, undefined, ENGLISH).action)).toBe(true);
    expect(unblocks(groupHeaderActions({ ...open, blockButtonRuleId: "r1" }, [named], zone, now, undefined, ENGLISH).action)).toBe(false);
    expect((["unblock", "unblockNow", "pauseRule"] as const).every((run) => unblocks({ label: "", run }))).toBe(true);
    expect((["block", "moreBlock", "resume", "moreUnblock", "resumeRule", "moreRule"] as const).some((run) => unblocks({ label: "Unblock", run }))).toBe(false);
  });

  it("tells what blocks one device by what its button runs, with a rule named Unblock", () => {
    const zone = "America/New_York";
    const now = new Date("2026-12-25T12:00:00Z");
    const off = { active: false, until: null, by: null };
    const group = { id: "g1", kind: "things", name: "Games", deviceCount: 2, suspension: off, allowance: off, internetRuleIds: [], blockButtonRuleId: "r1" } as unknown as Group;
    const named = { id: "r1", name: "Unblock", kind: "filter", filterValues: categories(4), scope: "group", groupIds: ["g1"], enabled: true, builtIn: null, mode: "always", pause: off, groupPauses: [] } as unknown as Rule;
    const everyone = { ...named, groupPauses: [{ groupId: "g1", pause: { active: true, until: null, kind: "pause", by: null } }] } as unknown as Rule;
    const lifted = { mac: "m1", groupId: "g1", overrides: [{ ruleId: "r1", kind: "pause", until: "2026-12-25T15:00:00Z", by: null }] } as unknown as Device;
    const plain = { mac: "m2", groupId: "g1" } as unknown as Device;
    const run = (device: Device, rule: Rule) => deviceHeaderActions(device, group, [rule], zone, now, ENGLISH).action;
    // Blocked by the rule: its button unblocks. Lifted for the one device, or for its group: it blocks.
    expect(unblocks(run(plain, named))).toBe(true);
    expect(unblocks(run(lifted, named))).toBe(false);
    expect(unblocks(run(plain, everyone))).toBe(false);
    // The same for the group's card and a child's ask: only a button that unblocks answers it.
    const ask = { id: "a1", about: "pause", state: "waiting", at: now.toISOString() } as unknown as NonNullable<Group["ask"]>;
    expect(askSheetOptions(ask, [named], zone, now, group, undefined, ENGLISH).map((option) => option.request)).toEqual([{ kind: "unblock", run: "pauseRule", ruleId: "r1", name: "Unblock" }]);
    expect(askSheetOptions(ask, [everyone], zone, now, group, undefined, ENGLISH)).toEqual([]);
    expect([groupCardStatus(group, [named], zone, now, ENGLISH).blocked, groupCardStatus(group, [everyone], zone, now, ENGLISH).blocked]).toEqual([true, false]);
  });

  it("knows a suggested rule by an id, one for each rule", () => {
    expect(suggestedRuleId("Children’s bedtime")).toBe("childrensBedtime");
    expect(suggestedRuleId("Teens’ bedtime")).toBe("teensBedtime");
    expect(suggestedRuleId("School mornings")).toBe("schoolMornings");
    expect(suggestedRuleId("Sam's bedtime")).toBeNull();
    expect(existingSuggestedRules([{ id: "r1", name: "Homework" }, { id: "r2", name: "Sam's bedtime" }])).toEqual({ homework: { id: "r1", groupIds: [] } });
  });

  it("reads the collapsed navigation sections a browser stored, as ids or as the titles it stored before", () => {
    expect(collapsedNavGroups('["Household","System"]')).toEqual(["household", "system"]);
    expect(collapsedNavGroups('["network","pairing"]')).toEqual(["network", "pairing"]);
    expect(collapsedNavGroups('["network",3,null]')).toEqual(["network"]);
    expect(collapsedNavGroups('{"network":true}')).toEqual([]);
    expect(collapsedNavGroups("not json")).toEqual([]);
  });

  it("marks an address that is not an HTTPS origin with a code", () => {
    for (const value of ["not a url", "http://familyfi.lan", "https://familyfi.lan/path"]) {
      expect(() => httpsOrigin(value)).toThrowError(expect.objectContaining({ code: "not_https_origin" }));
    }
  });
});
