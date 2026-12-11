/**
 * The Mock content filtering plugin's own levers, and `checkAgainstOffer`. The behaviour every
 * plugin shares is in `src/server/content-filter/conformance-cases.ts`.
 */

import { describe, expect, it } from "vitest";
import { MOCK_FULL_OFFER, MockContentFilterPlugin } from "@/server/content-filter/mock";
import { checkAgainstOffer, type ContentFilterOffer, type DesiredFilter } from "@/server/content-filter/plugin";

const MAC = "02:00:00:00:00:01";

function filter(key: string, overrides: Partial<DesiredFilter> = {}): DesiredFilter {
  return {
    key,
    ruleId: key,
    name: key,
    enabled: true,
    devices: [MAC],
    networkIds: [],
    windows: [],
    blockItems: ["adult"],
    blockDomains: [],
    allowDomains: [],
    safeSearch: false,
    youtubeRestricted: false,
    ...overrides,
  };
}

describe("content filter Mock plugin", () => {
  it("checkAgainstOffer has no problem with a filter the offer covers", () => {
    const covered = filter("a", {
      networkIds: ["network-1"],
      windows: [{ id: "w", days: [1], start: "20:00", end: "22:00" }],
      blockDomains: ["a.example"],
      allowDomains: ["b.example"],
      safeSearch: true,
      youtubeRestricted: true,
    });
    expect(checkAgainstOffer(MOCK_FULL_OFFER, covered)).toEqual([]);
  });

  it("checkAgainstOffer names each thing the offer doesn't cover", () => {
    const nothing: ContentFilterOffer = {
      name: "Nothing",
      blockDomains: false,
      allowDomains: false,
      items: [],
      safeSearch: null,
      youtubeRestricted: false,
      targets: { devices: false, networks: false },
      schedules: false,
    };
    const everything = filter("a", {
      networkIds: ["network-1"],
      windows: [{ id: "w", days: [1], start: "20:00", end: "22:00" }],
      blockItems: ["adult", "ads"],
      blockDomains: ["a.example"],
      allowDomains: ["b.example"],
      safeSearch: true,
      youtubeRestricted: true,
    });
    const problems = checkAgainstOffer(nothing, everything);
    expect(problems.map((problem) => problem.field)).toEqual([
      "blockDomains",
      "allowDomains",
      "blockItems",
      "blockItems",
      "safeSearch",
      "youtubeRestricted",
      "windows",
      "devices",
      "networkIds",
    ]);
    expect(problems[2].message).toBe("Nothing has nothing called adult.");
    expect(problems.every((problem) => problem.needs === undefined)).toBe(true);
  });

  it("writes counts creates, updates and deletes", async () => {
    const plugin = new MockContentFilterPlugin();
    await plugin.sync([filter("a")]);
    expect(plugin.writes()).toBe(1);
    await plugin.sync([filter("a", { blockItems: ["weapons"] })]);
    expect(plugin.writes()).toBe(2);
    await plugin.sync([]);
    expect(plugin.writes()).toBe(3);
  });

  it("failNextWrite fails one write and no more", async () => {
    const plugin = new MockContentFilterPlugin();
    plugin.failNextWrite();
    const outcomes = await plugin.sync([filter("a"), filter("b")]);
    expect(outcomes.map((outcome) => outcome.error)).toEqual(["The mock filter refused the write.", null]);
    expect(plugin.writes()).toBe(1);
  });

  it("deleteOutside removes a filter's object without a write", async () => {
    const plugin = new MockContentFilterPlugin();
    await plugin.sync([filter("a")]);
    plugin.deleteOutside("a");
    expect(plugin.writes()).toBe(1);
    expect(plugin.effective({ mac: MAC }).blockItems).toEqual([]);
  });

  it("a foreign object is never in a device's effective state", async () => {
    const plugin = new MockContentFilterPlugin();
    const foreign = plugin.addForeign();
    expect(plugin.effective({ mac: MAC })).toEqual({
      blockItems: [],
      blockDomains: [],
      allowDomains: [],
      safeSearch: false,
      youtubeRestricted: false,
    });
    expect(foreign.stillThere()).toBe(true);
    expect(plugin.writes()).toBe(0);
  });
});
