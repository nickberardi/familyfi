import { describe, expect, it } from "vitest";
import { askableByDefault, liftableItems, neutralItemName, siteItem } from "@/lib/filter-rules";
import { liftsInForce, subtractEntryLifts, subtractItemLifts } from "@/server/filters/item-lifts";
import type { FilterEntry } from "@/server/filters/plugin";
import { firewallParts, type PlanRule } from "@/server/unifi/plan-rules";

const NOW = new Date("2027-01-12T17:00:00Z");
const later = new Date(NOW.getTime() + 60_000);
const earlier = new Date(NOW.getTime() - 60_000);

const rule = (over: Partial<PlanRule> = {}): PlanRule => ({
  id: "r",
  name: "Games",
  useGeneratedName: false,
  kind: "filter",
  scope: "group",
  groupIds: ["a", "b"],
  networkIds: [],
  targetIds: [],
  domains: [],
  picks: ["dpi:8", "app:5"],
  sitesDeny: ["example.com"],
  sitesAllow: [],
  enabled: true,
  paused: false,
  system: false,
  liftedGroupIds: [],
  mode: "always",
  windows: [],
  ...over,
});

describe("per-item lifts", () => {
  it("names a filter rule's items, and who may ask for them by default", () => {
    expect(liftableItems({ picks: ["x"], sitesDeny: ["example.com"] })).toEqual(["x", siteItem("example.com")]);
    const catalog = [
      { key: "A", area: "parental" as const, name: "A", sensitive: true },
      { key: "S", area: "security" as const, name: "S" },
      { key: "G", area: "parental" as const, name: "G" },
    ];
    expect(["A", "S", "G", "app:1"].map((key) => askableByDefault(key, catalog))).toEqual([false, false, true, true]);
    expect(askableByDefault("G", null)).toBe(false);
    expect([neutralItemName(catalog[0]), neutralItemName(catalog[1]), neutralItemName(catalog[2]), neutralItemName(undefined)]).toEqual(["Adult content", "Safety", "Always on", "Always on"]);
  });

  it("keeps only lifts still in force", () => {
    const lifts = [
      { ruleId: "r", groupId: "a", itemKey: "x", until: null },
      { ruleId: "r", groupId: "a", itemKey: "y", until: earlier },
      { ruleId: "r", groupId: "a", itemKey: "z", until: later },
    ];
    expect(liftsInForce(lifts, NOW).map((lift) => lift.itemKey)).toEqual(["x", "z"]);
  });

  it("plans a lifted group on its own, with the item out, and every other rule and group as saved", () => {
    const saved = rule();
    const other = rule({ id: "v1", kind: "category", targetIds: [8], picks: [], sitesDeny: [] });
    const network = rule({ id: "n", scope: "network", groupIds: [] });
    const planned = subtractItemLifts(
      [saved, other, network],
      [
        { ruleId: "r", groupId: "a", itemKey: "dpi:8", until: later },
        { ruleId: "r", groupId: "a", itemKey: siteItem("example.com"), until: null },
        { ruleId: "r", groupId: "b", itemKey: "dpi:8", until: earlier },
        { ruleId: "r", groupId: "c", itemKey: "dpi:8", until: null },
        { ruleId: "r", groupId: "b", itemKey: "nope", until: null },
      ],
      NOW,
    );
    expect(planned).toHaveLength(4);
    expect(planned[0]).toEqual({ ...saved, groupIds: ["b"] });
    expect(planned[1]).toMatchObject({ groupIds: ["a"], picks: ["app:5"], sitesDeny: [], savedItems: { picks: ["dpi:8", "app:5"], sitesDeny: ["example.com"] } });
    expect(planned.slice(2)).toEqual([other, network]);
    // Every group lifted: no rule left for the rest.
    expect(subtractItemLifts([rule({ groupIds: ["a"] })], [{ ruleId: "r", groupId: "a", itemKey: "app:5", until: null }], NOW)).toHaveLength(1);
    // The apps part keeps its key with the categories gone.
    expect(firewallParts(planned[1]!).map((part) => part.part)).toEqual(["+apps"]);
    expect(firewallParts(rule({ picks: ["app:5"], sitesDeny: [] })).map((part) => part.part)).toEqual([""]);
  });

  it("takes lifted items out of a filter entry, websites included", () => {
    const group = { id: "a", devices: [], networkIds: [] };
    const entry: FilterEntry = {
      key: "k",
      ruleId: "r",
      group,
      name: "Games",
      what: { picks: ["A", "B"], sites: { deny: ["one.example", "two.example"], allow: ["ok.example"] } },
      state: "on",
      schedule: { kind: "always" },
      reason: { code: "sync", serviceText: "", changeId: "c" },
    };
    const bare: FilterEntry = { ...entry, key: "bare", what: { picks: ["A"] } };
    const [one, two, three] = subtractEntryLifts([entry, bare, { ...entry, key: "other", group: { ...group, id: "b" } }], [
      { ruleId: "r", groupId: "a", itemKey: "A", until: null },
      { ruleId: "r", groupId: "a", itemKey: siteItem("one.example"), until: null },
    ], NOW);
    expect(one!.what).toEqual({ picks: ["B"], sites: { deny: ["two.example"], allow: ["ok.example"] } });
    expect(two!.what).toEqual({ picks: [] });
    expect(three).toEqual({ ...entry, key: "other", group: { ...group, id: "b" } });
  });
});
