/**
 * `checkAgainstOffer` and `collapseSchedule`, against the Mock content filtering plugin's offer. The
 * behaviour every plugin shares is in `src/server/plugins/filter/conformance-cases.ts`.
 */

import { describe, expect, it } from "vitest";
import { MOCK_FULL_OFFER } from "@/server/plugins/filter/mock";
import {
  checkAgainstOffer,
  collapseSchedule,
  type FilterPluginOffer,
  type FilterValue,
  type Rule,
} from "@/server/plugins/filter/plugin";
import { inEnglish } from "../helpers/english";

const MAC = "02:00:00:00:00:01";

function rule(key: string, values: Record<string, FilterValue> = { gambling: true }, overrides: Partial<Rule> = {}): Rule {
  const items = new Map(MOCK_FULL_OFFER.items.map((item) => [item.id, item]));
  return {
    key,
    ruleId: key,
    name: key,
    enabled: true,
    impact: { mode: "groups", groupIds: ["group-1"] },
    schedule: [{ mode: "always" }],
    values: Object.fromEntries(
      Object.entries(values).map(([id, value]) => [
        id,
        { ...(items.get(id) ?? { id, name: id, section: "more" as const, type: "switch" as const, defaultValue: false, pluginValue: null }), value },
      ]),
    ),
    devicesImpacted: async () => [MAC],
    ...overrides,
  };
}

describe("content filter Mock plugin", () => {
  it("checkAgainstOffer has no problem with a rule the offer covers", () => {
    const covered = rule(
      "a",
      { basic: true, gambling: true, "block-websites": ["a.example"] },
      { schedule: [{ mode: "weekly", days: [1], time: { start: "20:00", end: "22:00" } }] },
    );
    expect(checkAgainstOffer(MOCK_FULL_OFFER, covered)).toEqual([]);
    const network = rule("b", { basic: true }, { impact: { mode: "networks", networkIds: ["network-1"] } });
    expect(checkAgainstOffer(MOCK_FULL_OFFER, network)).toEqual([]);
  });

  it("checkAgainstOffer names each thing the offer doesn't cover", () => {
    const nothing: FilterPluginOffer = {
      name: "Nothing",
      items: [],
      targets: { devices: false, groups: false, networks: false, household: true },
      schedules: [],
    };
    const everything = rule(
      "a",
      { gambling: true, basic: true },
      { schedule: [{ mode: "weekly", days: [1], time: null }] },
    );
    const problems = checkAgainstOffer(nothing, everything);
    expect(problems.map((problem) => problem.field)).toEqual(["gambling", "basic", "schedule", "impact"]);
    expect(inEnglish(problems[0].message)).toBe("Nothing has nothing called gambling.");
    expect(inEnglish(problems[3].message)).toBe("Nothing can't filter groups.");
    expect(problems.every((problem) => problem.needs === undefined)).toBe(true);
  });

  it("a schedule mode the offer lacks is a problem", () => {
    const weeklyOnly: FilterPluginOffer = { ...MOCK_FULL_OFFER, schedules: ["weekly"] };
    const daily = rule("a", { basic: true }, { schedule: [{ mode: "daily", time: null }] });
    expect(inEnglish(checkAgainstOffer(weeklyOnly, daily))).toEqual([
      { field: "schedule", message: "Mock Filter can't keep that kind of schedule." },
    ]);
  });

  it("an empty schedule and one of only always entries collapse to always", () => {
    expect(collapseSchedule([])).toEqual([{ mode: "always" }]);
    expect(collapseSchedule([{ mode: "always" }, { mode: "always" }])).toEqual([{ mode: "always" }]);
    const weekly = [{ mode: "weekly" as const, days: [1], time: null }];
    expect(collapseSchedule(weekly)).toBe(weekly);
    expect(checkAgainstOffer(MOCK_FULL_OFFER, rule("a", { basic: true }, { schedule: [] }))).toEqual([]);
  });

  it("always mixed with another mode is a problem", () => {
    const mixed = rule("a", { basic: true }, { schedule: [{ mode: "always" }, { mode: "daily", time: null }] });
    expect(inEnglish(checkAgainstOffer(MOCK_FULL_OFFER, mixed))).toEqual([
      { field: "schedule", message: "A rule is always on or scheduled, not both." },
    ]);
  });

  it("a value of the wrong shape for its item is a problem", () => {
    const problems = checkAgainstOffer(MOCK_FULL_OFFER, rule("a", { basic: ["a.example"], "block-websites": true }));
    expect(inEnglish(problems)).toEqual([
      { field: "basic", message: "Mock Filter can't take that value for Basic filtering." },
      { field: "block-websites", message: "Mock Filter can't take that value for Blocked websites." },
    ]);
  });

  it("a rule that impacts networks is a problem unless the offer takes networks", () => {
    const groupsOnly: FilterPluginOffer = {
      ...MOCK_FULL_OFFER,
      targets: { devices: false, groups: true, networks: false, household: false },
    };
    const network = rule("a", { basic: true }, { impact: { mode: "networks", networkIds: ["network-1"] } });
    expect(inEnglish(checkAgainstOffer(groupsOnly, network))).toEqual([
      { field: "impact", message: "Mock Filter can't filter networks." },
    ]);
  });
});
