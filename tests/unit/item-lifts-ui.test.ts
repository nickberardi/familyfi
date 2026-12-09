import { describe, expect, it } from "vitest";

import { askSheetChoices, askSheetCustom, askSheetTitle, groupAskLine } from "@/lib/group-ask";
import { answerAsk, endGroupItemLift, liftGroupItem } from "@/lib/group-writes";
import type { HouseholdStore, MutateOptions } from "@/lib/household-store";
import { applyingNote, askedItem, groupFilterItems, groupItemLifts, itemLifted, itemName, itemNames, itemOverlapPrompt, itemUnblockCustom, itemUnblockSheet } from "@/lib/item-lifts";
import type { Rule } from "@/lib/rules";
import type { Group, GroupAsk } from "@/lib/types";

const TZ = "America/New_York";
// Monday 16 November 2026, 4:30 PM in New York.
const NOW = new Date("2026-11-16T21:30:00Z");
const names = new Map([["app:5", "Roblox"], ["GAMBLING", "Gambling"]]);
const sam = { id: "g1", name: "Sam", ask: undefined } as unknown as Group;

const schoolNights = {
  id: "r1",
  name: "School nights",
  kind: "filter",
  scope: "group",
  groupIds: ["g1"],
  picks: ["app:5", "GAMBLING", "ADVERTISEMENT"],
  sitesDeny: ["example.com"],
  enabled: true,
  mode: "scheduled",
  windows: [{ name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "16:00", end: "21:00" }],
  itemLifts: [
    { groupId: "g1", item: "app:5", until: "2026-11-16T22:10:00Z", appliesAt: "2026-11-16T21:31:00Z", by: null },
    { groupId: "g1", item: "site:example.com", until: null, appliesAt: "2026-11-16T21:00:00Z", by: null },
    { groupId: "g2", item: "GAMBLING", until: null, appliesAt: "2026-11-16T21:00:00Z", by: null },
    { groupId: "g1", item: "GAMBLING", until: "2026-11-16T21:00:00Z", appliesAt: "2026-11-16T20:00:00Z", by: null },
  ],
  itemAsks: [{ askId: "a1", groupId: "g1", item: "app:5" }],
} as unknown as Rule;
const always = { ...schoolNights, id: "r2", name: "Always", mode: "always", windows: [], itemAsks: [{ askId: "a2", groupId: "g1", item: "GAMBLING" }] } as unknown as Rule;

describe("one item lifted for one group", () => {
  it("names items, and tells whether one is lifted now", () => {
    expect([itemName("app:5", names), itemName("site:example.com", names), itemName("dpi:9", names)]).toEqual(["Roblox", "example.com", "dpi:9"]);
    expect(itemLifted(schoolNights, "g1", "app:5", NOW)).toBe(true);
    expect(itemLifted(schoolNights, "g1", "GAMBLING", NOW)).toBe(false);
    expect(itemLifted({}, "g1", "app:5", NOW)).toBe(false);
  });

  it("offers the unblock sheet's choices, with the window's end while one is on", () => {
    const sheet = itemUnblockSheet(sam, schoolNights, "Roblox", TZ, NOW);
    expect(sheet.title).toBe("Unblock Roblox for Sam?");
    expect(sheet.body).toBe("Roblox stops being blocked for Sam. Everything else in School nights, and the rule for everyone else, stays as it is.");
    expect(sheet.choices.map((choice) => [choice.label, choice.note])).toEqual([
      ["For 30 minutes", "blocks again at 5:00 PM"],
      ["For an hour", "blocks again at 5:30 PM"],
      ["Until School nights ends", "blocks again at 9:00 PM"],
      ["For…", "choose how long"],
      ["Until…", "choose a time"],
      ["Until I block it again", "no end time"],
    ]);
    expect(itemUnblockSheet(sam, always, "Roblox", TZ, NOW).choices).toHaveLength(5);
  });

  it("lists the group's lifts, soonest end first, with the countdown until the filter has it", () => {
    expect(groupItemLifts(sam, [schoolNights], names, TZ, NOW, "UniFi Network")).toEqual([
      { ruleId: "r1", item: "app:5", title: "Roblox allowed", until: "until 5:10 PM", note: "UniFi Network has it in about 1 minute. Sam may need to close Roblox and open it again." },
      { ruleId: "r1", item: "site:example.com", title: "example.com allowed", until: "until you block it again", note: null },
    ]);
    expect(groupItemLifts(sam, [{ id: "x" }], names, TZ, NOW)).toEqual([]);
    expect(applyingNote("Your filter", "Sam", "Roblox", undefined, NOW)).toBeNull();
    expect(applyingNote("Your filter", "Sam", "Roblox", "2026-11-16T21:33:00Z", NOW)).toBe("Your filter has it in about 3 minutes. Sam may need to close Roblox and open it again.");
  });

  it("asks before lifting an item that shares sites with another blocked one", () => {
    const catalog = [
      { key: "GAMBLING", area: "parental" as const, name: "Gambling", overlaps: ["ADVERTISEMENT"] },
      { key: "ADVERTISEMENT", area: "privacy" as const, name: "Ads" },
    ];
    expect(itemOverlapPrompt(schoolNights, "GAMBLING", catalog)).toMatchObject({ title: "These share some websites", both: "Lift both", one: "Just this one" });
    expect(itemOverlapPrompt(schoolNights, "app:5", catalog)).toBeNull();
    expect(itemOverlapPrompt(schoolNights, "GAMBLING", null)).toBeNull();
    expect(itemOverlapPrompt({}, "GAMBLING", catalog)).toBeNull();
  });

  it("sends the group's allow and disallow with the item", async () => {
    const sent: { path: string; body?: unknown; notice?: string }[] = [];
    const mutate = (async (run: (send: (path: string, init?: { body?: unknown }) => Promise<unknown>) => Promise<unknown>, options: MutateOptions = {}) => {
      await run(async (path, init) => {
        sent.push({ path, body: init?.body, notice: options.feedback?.notice });
        return {};
      });
      return {};
    }) as unknown as HouseholdStore["mutate"];
    await liftGroupItem(mutate, sam, schoolNights, "app:5", "Roblox", "2026-11-16T22:00:00Z", TZ);
    await liftGroupItem(mutate, sam, schoolNights, "GAMBLING", "Gambling", null, TZ, "lift");
    await endGroupItemLift(mutate, sam, schoolNights, "app:5", "Roblox");
    expect(sent).toEqual([
      { path: "/api/v1/groups/g1/rules/r1/allow", body: { item: "app:5", until: "2026-11-16T22:00:00Z" }, notice: "Roblox allowed for Sam until 5:00 PM." },
      { path: "/api/v1/groups/g1/rules/r1/allow", body: { item: "GAMBLING", until: null, overlaps: "lift" }, notice: "Gambling allowed for Sam until you block it again." },
      { path: "/api/v1/groups/g1/rules/r1/disallow", body: { item: "app:5" }, notice: "Roblox is blocked again for Sam." },
    ]);
  });
});

describe("a child's ask for one item", () => {
  const ask = (id: string, ruleId: string, minutes?: number): GroupAsk => ({ id, about: "rule", ruleId, ...(minutes ? { minutes } : {}), state: "waiting", at: "2026-11-16T21:24:00Z", expiresAt: "2026-11-16T22:24:00Z" });

  it("names the item it asks for", () => {
    expect(askedItem("a1", [schoolNights], names)).toEqual({ item: "app:5", name: "Roblox" });
    expect(askedItem("zz", [schoolNights, {}], names)).toBeNull();
    expect(askSheetTitle(sam, ask("a1", "r1", 30), [schoolNights], names)).toBe("Sam asked for 30 minutes of Roblox");
    expect(groupAskLine({ ask: ask("a1", "r1") }, [schoolNights], NOW, names)).toBe("Asked for Roblox");
  });

  it("offers the asked length on an always-on rule, and the parent's own time", () => {
    const choices = askSheetChoices(ask("a2", "r2", 30), [always], TZ, NOW, 15);
    expect(choices.map((choice) => choice.label)).toEqual(["Allow 30 minutes", "For…", "Until…", "Not now"]);
    expect(askSheetChoices(ask("a2", "r2"), [always], TZ, NOW, 15).map((choice) => choice.label)).toEqual(["Not now"]);
    expect(askSheetCustom({ kind: "for", minutes: 45 }, ask("a2", "r2", 30), [always], TZ, NOW)).toEqual({ label: expect.any(String), note: "until 5:15 PM", request: { kind: "until", until: "2026-11-16T22:15:00.000Z" } });
    expect(askSheetCustom({ kind: "until", clock: "18:00" }, ask("a2", "r2", 30), [always], TZ, NOW)).toMatchObject({ note: "until 6:00 PM" });
    expect(askSheetCustom({ kind: "until", clock: "99:99" } as never, ask("a2", "r2", 30), [always], TZ, NOW)).toBeNull();
  });
});

describe("a rule kind this build doesn't know", () => {
  it("reads as itself, and edits as a filter rule", async () => {
    const { isRuleKind } = await import("@/lib/rules");
    const { fromRule } = await import("@/lib/rule-editor");
    expect(isRuleKind("filter")).toBe(true);
    expect(isRuleKind("protections")).toBe(false);
    expect(fromRule({ ...schoolNights, kind: "protections" } as Rule).kind).toBe("filter");
    expect(fromRule(schoolNights).kind).toBe("filter");
  });
});

describe("the parent's item screens (issue 616)", () => {
  const sent: { path: string; body?: unknown; notice?: string }[] = [];
  const mutate = (async (run: (send: (path: string, init?: { body?: unknown }) => Promise<unknown>) => Promise<unknown>, options: MutateOptions = {}) => {
    await run(async (path, init) => {
      sent.push({ path, body: init?.body, notice: options.feedback?.notice });
      return {};
    });
    return {};
  }) as unknown as HouseholdStore["mutate"];

  it("names an item from the slots, the filter's catalog and the gateway's names", () => {
    const all = itemNames(new Map([["app:5", "Roblox"], ["category:9", "Shopping"]]), [{ key: "GAMBLING", area: "parental", name: "Gambling" }]);
    expect([itemName("slot:video", all), itemName("GAMBLING", all), itemName("app:5", all), itemName("dpi:9", all)]).toEqual(["Video", "Gambling", "Roblox", "Shopping"]);
    expect(itemName("GAMBLING", itemNames(new Map(), null))).toBe("GAMBLING");
  });

  it("lists what each filter rule blocks for the group, leaving out lifted items", () => {
    expect(groupFilterItems(sam, [schoolNights], names, NOW)).toEqual([
      { ruleId: "r1", ruleName: "School nights", items: [
        { ruleId: "r1", item: "GAMBLING", name: "Gambling" },
        { ruleId: "r1", item: "ADVERTISEMENT", name: "ADVERTISEMENT" },
      ] },
    ]);
    expect(groupFilterItems(sam, [{ ...schoolNights, enabled: false } as Rule], names, NOW)).toEqual([]);
    expect(groupFilterItems({ id: "g9" }, [schoolNights], names, NOW)).toEqual([]);
  });

  it("keeps v1 rules as they were: no item rows, lifted whole", () => {
    const v1 = [
      { ...schoolNights, id: "c1", kind: "category", picks: undefined, sitesDeny: undefined, targetIds: [4] },
      { ...schoolNights, id: "a1", kind: "app", picks: undefined, sitesDeny: undefined, targetIds: [5] },
      { ...schoolNights, id: "d1", kind: "domain", picks: undefined, sitesDeny: undefined, domains: ["example.com"] },
    ] as unknown as Rule[];
    expect(groupFilterItems(sam, v1, names, NOW)).toEqual([]);
  });

  it("turns For… and Until… into an end from the tap", () => {
    expect(itemUnblockCustom({ kind: "for", minutes: 45 }, TZ, NOW)).toMatchObject({ note: "blocks again at 5:15 PM", until: "2026-11-16T22:15:00.000Z" });
    expect(itemUnblockCustom({ kind: "until", clock: "18:00" }, TZ, NOW)).toMatchObject({ note: "blocks again at 6:00 PM" });
    expect(itemUnblockCustom({ kind: "until", clock: "99:99" }, TZ, NOW)).toBeNull();
  });

  it("answers an ask for one item yes with the overlap choice, naming the item", async () => {
    sent.length = 0;
    const ask: GroupAsk = { id: "a1", about: "rule", ruleId: "r1", minutes: 30, state: "waiting", at: "2026-11-16T21:24:00Z", expiresAt: "2026-11-16T22:24:00Z" };
    const group = { ...sam, ask } as Group;
    const option = { label: "Allow 30 minutes", note: "until 5:00 PM", request: { kind: "asked" as const } };
    await answerAsk(mutate, group, ask, option, "School nights", NOW, undefined, TZ, { name: "Roblox", overlaps: "keep" });
    await answerAsk(mutate, group, ask, option, "School nights", NOW, undefined, TZ, { name: "Roblox" });
    await answerAsk(mutate, group, ask, option, "School nights", NOW, undefined, TZ);
    expect(sent).toEqual([
      { path: "/api/v1/groups/g1/rules/r1/allow", body: { askId: "a1", overlaps: "keep" }, notice: "Roblox allowed for Sam until 5:00 PM." },
      { path: "/api/v1/groups/g1/rules/r1/allow", body: { askId: "a1" }, notice: "Roblox allowed for Sam until 5:00 PM." },
      { path: "/api/v1/groups/g1/rules/r1/allow", body: { askId: "a1" }, notice: "School nights is off for Sam until 5:00 PM." },
    ]);
  });
});
