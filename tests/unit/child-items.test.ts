import { describe, expect, it } from "vitest";

import { groupDayOf, type GroupDay } from "@/lib/child-day";
import {
  childFilterRows,
  filterDayItems,
  filterTopAnswer,
  childItemChoices,
  childItemCountingDown,
  childItemOpenText,
  childItemOpens,
  closedChoice,
  offSentence,
  whatTitle,
} from "@/lib/child-items";
import type { Rule } from "@/lib/rules";

type Filter = NonNullable<GroupDay["filters"]>[number];
const filter = (patch: Partial<Filter> = {}): Filter => ({
  ruleId: "r1",
  name: "School nights",
  mode: "scheduled",
  items: [
    { item: "app:roblox", name: "Roblox", askable: true, allowed: null },
    { item: "app:tiktok", name: "TikTok", askable: true, allowed: { by: null, until: null } },
    { name: "Adult content", askable: false, allowed: null },
    { name: "Adult content", askable: false, allowed: null },
  ],
  ...patch,
});
const me = (filters?: Filter[]) => ({ group: { id: "g1", name: "Child" }, ...(filters ? { filters } : {}) });

describe("a child's ask for one item", () => {
  it("offers the askable items not lifted, and neutral names once", () => {
    expect(childItemChoices(me([filter()]), "r1")).toEqual({ ruleId: "r1", ruleName: "School nights", items: [{ item: "app:roblox", name: "Roblox" }], closed: ["Adult content"] });
  });

  it("keeps the whole-rule ask on a server before API 2.4 and for other rules", () => {
    expect(childItemChoices(me(), "r1")).toBeUndefined();
    expect(childItemChoices(me([filter()]), "r2")).toBeUndefined();
    expect(childItemChoices(me([filter({ items: [{ name: "Safety", askable: false, allowed: null }] })]), "r1")).toBeUndefined();
  });

  it("gives filter rules their own row: always on all day, a window while it is on", () => {
    const rules = [{ id: "r1", windows: [{ id: "w1", name: "Evenings", days: [0, 1, 2, 3, 4, 5, 6], start: "16:00", end: "21:00" }] }];
    const filters = [filter({ ruleId: "r2", name: "Group chats", mode: "always" }), filter()];
    const rows = (at: string) => childFilterRows(rules, me(filters), "UTC", new Date(at)).map((row) => [row.time, row.title, row.detail, row.until]);
    expect(rows("2026-11-16T17:00:00Z")).toEqual([
      ["All day", "Group chats", "Always. Roblox is off.", undefined],
      ["Now", "Evenings", "4 PM until 9 PM. Roblox is off.", "9 PM"],
    ]);
    expect(rows("2026-11-16T22:00:00Z")).toEqual([["All day", "Group chats", "Always. Roblox is off.", undefined]]);
    const asked = { ...me(filters), ask: { id: "a1", about: "rule", ruleId: "r1", minutes: 30, state: "waiting", at: "2026-11-16T17:05:00Z", item: "Roblox", by: null } } as unknown as Parameters<typeof childFilterRows>[1];
    expect(childFilterRows(rules, asked, "UTC", new Date("2026-11-16T17:10:00Z")).map((row) => row.waiting)).toEqual([
      undefined,
      "You asked for 30 more minutes of Roblox at 5:05 PM. Waiting for an answer.",
    ]);
  });

  it("words the sheet", () => {
    expect(whatTitle(30)).toBe("What do you need 30 minutes of?");
    expect(whatTitle(60)).toBe("What do you need 1 hour of?");
    expect(whatTitle(null)).toBe("What do you need more time of?");
    expect(offSentence(["Social", "TikTok", "Roblox"])).toBe("Social, TikTok and Roblox are off.");
    expect(closedChoice("Safety")).toBe("Safety · Always on");
    expect(closedChoice("Always on")).toBe("Always on");
  });

  it("counts down until the item opens, then says to close it and open it again", () => {
    const until = "2026-11-16T17:10:00Z";
    const applies = "2026-11-16T16:30:48Z";
    expect(childItemOpenText("Roblox", until, applies, "UTC", new Date("2026-11-16T16:30:00Z"))).toBe("Roblox is allowed until 5:10 PM. Ready in 0:48. If it still doesn’t open, close it and open it again.");
    expect(childItemOpenText("Roblox", until, applies, "UTC", new Date("2026-11-16T16:31:00Z"))).toBe("Roblox is allowed until 5:10 PM. If it still doesn’t open, close it and open it again.");
    const rules = [{ id: "r1", itemLifts: [{ groupId: "g1", item: "app:roblox", until, appliesAt: applies, by: null }] }];
    const now = new Date("2026-11-16T16:30:00Z");
    expect(childItemOpens(rules, me([filter()]), "UTC", now).map((open) => open.name)).toEqual(["Roblox"]);
    expect(childItemCountingDown(rules, "g1", now)).toBe(true);
    expect(childItemOpens(rules, me([filter()]), "UTC", new Date("2026-11-16T17:11:00Z"))).toEqual([]);
  });

  it("names the asked item on the group's ask", () => {
    const rule = {
      id: "r1",
      name: "School nights",
      kind: "filter",
      version: 2,
      scope: "group",
      enabled: true,
      builtIn: null,
      groupIds: ["g1"],
      mode: "always",
      windows: [],
      pause: { active: false, until: null, kind: "pause", by: null },
      groupPauses: [],
      items: [{ item: "app:roblox", name: "Roblox", askable: true }],
      itemAsks: [{ askId: "a1", groupId: "g1", item: "app:roblox" }],
    } as unknown as Rule;
    const group = { id: "g1", name: "Child", suspension: { active: false }, allowance: { active: false }, ask: { id: "a1", about: "rule", ruleId: "r1", minutes: 30, state: "waiting", at: "2026-11-16T16:24:00Z" } } as never;
    expect(groupDayOf(group, [rule], "UTC", new Date("2026-11-16T16:30:00Z")).ask?.item).toBe("Roblox");
  });

  it("says what a filter row turns off instead of \"Nothing is blocked\"", () => {
    const open = { sign: "allowed", tone: "on", title: "Nothing is blocked", sentence: "Nothing is planned for today." } as const;
    const row = { ruleId: "r1", ruleName: "School nights", items: [], closed: [], time: "Now", title: "School nights", detail: "", until: "9 PM" };
    const day = { day: { kind: "open" } } as unknown as Parameters<typeof filterTopAnswer>[1];
    expect(filterTopAnswer(open, day, [row])).toEqual({ sign: "window", tone: "window", title: "School nights until 9 PM", sentence: "Some apps and websites are off." });
    expect(filterTopAnswer(open, day, [])).toBe(open);
    const paused = { day: { kind: "paused" } } as unknown as Parameters<typeof filterTopAnswer>[1];
    expect(filterTopAnswer(open, paused, [row])).toBe(open);
    const items = [{ time: "Now", now: true, tone: "on", sign: "allowed", title: "Not blocked", detail: "For the rest of today" }, { time: "9 PM", now: false, tone: "window", sign: "window", title: "Bedtime", detail: "" }] as Parameters<typeof filterDayItems>[0];
    expect(filterDayItems(items, day, [row]).map((item) => item.title)).toEqual(["Bedtime"]);
  });
});
