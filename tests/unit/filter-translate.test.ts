import { describe, expect, it } from "vitest";
import { zonedWallTimeToUtc } from "@/lib/clock";
import type { CatalogItem, FilterEntry } from "@/server/filters/plugin";
import { BATCH_MS, queueWrites } from "@/server/filters/queue";
import { resolveRequires, serviceReason, translateEntries, windowActive } from "@/server/filters/translate";

const ZONE = "America/New_York";
const local = (day: number, hour: number, minute = 0) => zonedWallTimeToUtc(ZONE, 2027, 1, day, hour, minute);

const CATALOG: CatalogItem[] = [
  { key: "FAMILY", area: "parental", name: "Adult content", sensitive: true },
  { key: "ADVERTISEMENT", area: "privacy", name: "Ads" },
  { key: "sites.deny", area: "websites", name: "Always block", requires: { anyOf: ["FAMILY", "ADVERTISEMENT"], default: "FAMILY", why: "Websites need basic filtering." } },
  { key: "sites.allow", area: "websites", name: "Always allow", requires: { anyOf: ["FAMILY", "ADVERTISEMENT"], default: "FAMILY", why: "Websites need basic filtering." } },
];

function filterEntry(overrides: Partial<FilterEntry> = {}): FilterEntry {
  return {
    key: "rule:r1:always|g1",
    ruleId: "r1",
    group: { id: "g1", devices: [{ id: "d1", mac: "02:00:00:00:00:01" }], networkIds: [] },
    name: "Rule r1",
    what: { picks: ["ADVERTISEMENT"] },
    state: "on",
    schedule: { kind: "always" },
    reason: { code: "rule_saved", serviceText: "FamilyFi rule r1", changeId: "c1" },
    ...overrides,
  };
}

// 2027-01-12 is a Tuesday (2).
const evening = { kind: "window" as const, days: [2], start: "18:00", end: "20:00", timezone: ZONE };
const overnight = { kind: "window" as const, days: [2], start: "21:00", end: "07:00", timezone: ZONE };

describe("windowActive", () => {
  it("is in force from the start up to the end, on its days, in its own time zone", () => {
    expect(windowActive(evening, local(12, 17, 59))).toBe(false);
    expect(windowActive(evening, local(12, 18))).toBe(true);
    expect(windowActive(evening, local(12, 19, 59))).toBe(true);
    expect(windowActive(evening, local(12, 20))).toBe(false);
    expect(windowActive(evening, local(13, 18, 30))).toBe(false);
  });

  it("runs an overnight window into the next morning, which belongs to the day it started", () => {
    expect(windowActive(overnight, local(12, 22))).toBe(true);
    expect(windowActive(overnight, local(13, 6, 59))).toBe(true);
    expect(windowActive(overnight, local(13, 7))).toBe(false);
    expect(windowActive(overnight, local(12, 6))).toBe(false);
    expect(windowActive(overnight, local(13, 22))).toBe(false);
  });
});

describe("translateEntries", () => {
  const native = { policy: { schedule: true, state: true } };
  const none = { policy: { schedule: false, state: false } };

  it("passes windows and the off state through to a plugin that holds them", () => {
    const entries = [filterEntry({ schedule: evening }), filterEntry({ key: "k2", state: "off" })];
    expect(translateEntries(entries, native, CATALOG, local(12, 12)).entries).toEqual(entries);
  });

  it("turns a window into always, with the state the window calls for now, when the plugin can't hold one", () => {
    const holdsState = { policy: { schedule: false, state: true } };
    const inside = translateEntries([filterEntry({ schedule: evening })], holdsState, CATALOG, local(12, 19)).entries;
    expect(inside).toEqual([filterEntry({ schedule: { kind: "always" }, state: "on" })]);
    const outside = translateEntries([filterEntry({ schedule: evening })], holdsState, CATALOG, local(12, 21)).entries;
    expect(outside).toEqual([filterEntry({ schedule: { kind: "always" }, state: "off" })]);
    const offInside = translateEntries([filterEntry({ schedule: evening, state: "off" })], holdsState, CATALOG, local(12, 19)).entries;
    expect(offInside[0]?.state).toBe("off");
  });

  it("leaves an entry out when it is off and the plugin can't hold an object switched off", () => {
    expect(translateEntries([filterEntry({ state: "off" })], none, CATALOG, local(12, 12)).entries).toEqual([]);
    expect(translateEntries([filterEntry({ schedule: evening })], none, CATALOG, local(12, 12)).entries).toEqual([]);
    expect(translateEntries([filterEntry({ schedule: evening })], none, CATALOG, local(12, 19)).entries).toHaveLength(1);
  });

  it("adds a requirement's default when nothing that satisfies it is picked, and records why", () => {
    const sitesOnly = filterEntry({ what: { picks: [], sites: { deny: ["blocked.example"], allow: ["open.example"] } } });
    const { entries, added } = translateEntries([sitesOnly], native, CATALOG, local(12, 12));
    expect(entries[0]?.what.picks).toEqual(["FAMILY"]);
    expect(added).toEqual([{ entryKey: sitesOnly.key, pick: "FAMILY", for: "sites.deny", why: "Websites need basic filtering." }]);
  });

  it("adds nothing when a pick already satisfies the requirement, or nothing requires one", () => {
    const withAds = filterEntry({ what: { picks: ["ADVERTISEMENT"], sites: { deny: ["blocked.example"], allow: [] } } });
    expect(resolveRequires(withAds, CATALOG)).toEqual({ entry: withAds, added: [] });
    const emptySites = filterEntry({ what: { picks: [], sites: { deny: [], allow: [] } } });
    expect(resolveRequires(emptySites, CATALOG).added).toEqual([]);
  });

  it("never changes the entries it was given", () => {
    const original = filterEntry({ what: { picks: [], sites: { deny: ["blocked.example"], allow: [] } }, schedule: evening });
    const copy = structuredClone(original);
    translateEntries([original], none, CATALOG, local(12, 19));
    expect(original).toEqual(copy);
  });
});

describe("serviceReason", () => {
  it("carries the rule, the item and the change id only", () => {
    expect(serviceReason({ code: "lift", ruleId: "r1", itemKey: "FAMILY", changeId: "c9" })).toEqual({ code: "lift", serviceText: "FamilyFi rule r1, item FAMILY", changeId: "c9" });
    expect(serviceReason({ code: "rule_deleted", ruleId: "r2", changeId: "c10" }).serviceText).toBe("FamilyFi rule r2");
  });
});

describe("queueWrites", () => {
  const now = new Date("2027-01-12T17:00:00Z");
  const at = (ms: number) => new Date(now.getTime() + ms);

  it("sends writes to one object within five seconds as one, after the batch closes", () => {
    const queued = queueWrites(
      [
        { objectKey: "a", lift: false, requestedAt: at(0), payload: "first" },
        { objectKey: "b", lift: false, requestedAt: at(1000), payload: "other" },
        { objectKey: "a", lift: false, requestedAt: at(BATCH_MS - 1), payload: "second" },
      ],
      30,
      now,
    );
    expect(queued.map((write) => [write.objectKey, write.payload, write.merged, write.sendAt.getTime() - now.getTime()])).toEqual([
      ["a", "second", 2, BATCH_MS],
      ["b", "other", 1, BATCH_MS + 1000],
    ]);
  });

  it("puts lifts first and keeps within the limit in any minute", () => {
    const pending = [0, 1, 2].map((index) => ({ objectKey: `o${index}`, lift: index === 2, requestedAt: at(index), payload: index }));
    const queued = queueWrites(pending, 2, now);
    expect(queued.map((write) => write.payload)).toEqual([2, 0, 1]);
    expect(queued[2]!.sendAt.getTime() - queued[0]!.sendAt.getTime()).toBeGreaterThanOrEqual(60_000);
  });

  it("refuses a limit below one write a minute", () => {
    expect(() => queueWrites([], 0, now)).toThrow(/at least one write a minute/);
  });
});
