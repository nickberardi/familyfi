import { describe, expect, it } from "vitest";
import { AssignmentState } from "@prisma/client";
import { pluginRules, type FilterDevice, type StoredFilterRule } from "@/server/plugins/filter/plugin-rules";
import type { FilterValue, PluginValue } from "@/server/plugins/filter/plugin";

function stored(over: Partial<StoredFilterRule> = {}): StoredFilterRule {
  return {
    id: "r1",
    name: "Safe searching",
    useGeneratedName: false,
    enabled: true,
    paused: false,
    scope: "group",
    groupIds: ["g1", "g2"],
    networkIds: [],
    liftedGroupIds: [],
    liftedMacs: [],
    mode: "always",
    windows: [],
    rows: {},
    values: { FAMILY: true },
    ...over,
  };
}

const device = (mac: string, groupId: string | null, over: Partial<FilterDevice> = {}): FilterDevice => ({
  mac,
  assignment: AssignmentState.assigned,
  groupId,
  ...over,
});

describe("pluginRules", () => {
  it("an always-on filter rule becomes one rule that impacts its groups, always, with its values", () => {
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored()], devices: [] });
    expect(rule).toMatchObject({
      key: "rule:r1",
      ruleId: "r1",
      name: "Safe searching",
      enabled: true,
      impact: { mode: "groups", groupIds: ["g1", "g2"] },
      schedule: [{ mode: "always" }],
    });
    expect(Object.keys(rule.values)).toEqual(["FAMILY"]);
    expect(rule.values.FAMILY.value).toBe(true);
  });

  it("a scheduled filter rule has one weekly schedule entry per window, in order", () => {
    const [rule] = pluginRules({
      plugin: "unifi",
      rules: [stored({
        mode: "scheduled",
        windows: [
          { id: "w2", name: "", position: 1, days: [6], start: "10:00", end: "12:00" },
          { id: "w1", name: "", position: 0, days: [1, 2], start: "21:00", end: "07:00" },
        ],
      })],
      devices: [],
    });
    expect(rule.schedule).toEqual([
      { mode: "weekly", days: [1, 2], time: { start: "21:00", end: "07:00" } },
      { mode: "weekly", days: [6], time: { start: "10:00", end: "12:00" } },
    ]);
  });

  it("a group the rule is lifted for leaves the impact, and the others stay", () => {
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored({ liftedGroupIds: ["g1"] })], devices: [] });
    expect(rule.impact).toEqual({ mode: "groups", groupIds: ["g2"] });
    expect(rule.enabled).toBe(true);
  });

  it.each<Record<string, FilterValue>>([{ FAMILY: true }, { DPI_CATEGORY_4: true }])("a device the rule is lifted for alone leaves %o, and the rest of its group stays", async (values) => {
    const devices = [device("02:00:00:00:00:01", "g1"), device("02:00:00:00:00:02", "g1"), device("02:00:00:00:00:03", "g2")];
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored({ values, liftedMacs: ["02:00:00:00:00:01"] })], devices });
    expect(rule).toMatchObject({ enabled: true, impact: { mode: "groups", groupIds: ["g1", "g2"] } });
    expect(await rule.devicesImpacted()).toEqual(["02:00:00:00:00:02", "02:00:00:00:00:03"]);
  });

  it("a rule lifted for each device alone keeps them and is switched off", async () => {
    const devices = [device("02:00:00:00:00:01", "g1"), device("02:00:00:00:00:02", "g2")];
    const macs = devices.map((each) => each.mac!);
    for (const over of [{ liftedMacs: macs }, { liftedGroupIds: ["g2"], liftedMacs: [macs[0]!] }]) {
      const [rule] = pluginRules({ plugin: "unifi", rules: [stored(over)], devices });
      expect(rule.enabled).toBe(false);
      expect(await rule.devicesImpacted()).toEqual(macs);
    }
  });

  it("a rule lifted for every group keeps its groups and is switched off", () => {
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored({ liftedGroupIds: ["g1", "g2"] })], devices: [] });
    expect(rule.impact).toEqual({ mode: "groups", groupIds: ["g1", "g2"] });
    expect(rule.enabled).toBe(false);
  });

  it("a paused or switched-off rule is switched off", () => {
    const [paused, off] = pluginRules({ plugin: "unifi", rules: [stored({ paused: true }), stored({ id: "r2", enabled: false })], devices: [] });
    expect(paused.enabled).toBe(false);
    expect(off.enabled).toBe(false);
  });

  it("devicesImpacted never has the FamilyFi computer or a device outside the managed networks", async () => {
    const [rule] = pluginRules({
      plugin: "unifi",
      rules: [stored()],
      devices: [
        device("02:00:00:00:00:03", "g1"),
        device("02:00:00:00:00:01", "g2"),
        device("02:00:00:00:00:02", "g1", { inScope: false }),
        device("02:00:00:00:00:04", "g1"),
        device("02:00:00:00:00:05", "g3"),
        device("02:00:00:00:00:06", "g1", { assignment: AssignmentState.quarantined }),
      ],
      familyfiMac: "02:00:00:00:00:04",
    });
    expect(await rule.devicesImpacted()).toEqual(["02:00:00:00:00:01", "02:00:00:00:00:03"]);
  });

  it("devicesImpacted follows a device that joins the group after the rule was built", async () => {
    const devices = [device("02:00:00:00:00:01", "g1")];
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored()], devices });
    devices.push(device("02:00:00:00:00:02", "g2"));
    expect(await rule.devicesImpacted()).toEqual(["02:00:00:00:00:01", "02:00:00:00:00:02"]);
  });

  it("an item with no stored value has its default and no pluginValue", () => {
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored({ values: { FAMILY: true } })], devices: [] });
    expect(rule.values.FAMILY.pluginValue).toBeNull();
    // Safe Search is off by default, so it is left out.
    expect(rule.values.SAFE_SEARCH).toBeUndefined();
  });

  it("an item with a stored value carries its row as pluginValue", () => {
    const now = new Date();
    const row: PluginValue<FilterValue> = {
      id: "row-1", houseId: "house-1", plugin: "unifi", scope: "rule:r1", key: "SAFE_SEARCH", value: true, createdAt: now, updatedAt: now,
    };
    const [rule] = pluginRules({ plugin: "unifi", rules: [stored({ values: { FAMILY: true, SAFE_SEARCH: true }, rows: { SAFE_SEARCH: row } })], devices: [] });
    expect(rule.values.SAFE_SEARCH).toMatchObject({ value: true, pluginValue: row });
  });

  it("basic filtering and a category on one rule give a content filter and a firewall rule", () => {
    const rules = pluginRules({ plugin: "unifi", rules: [stored({ values: { FAMILY: true, DPI_CATEGORY_4: true } })], devices: [] });
    expect(rules.map((rule) => [rule.key, Object.keys(rule.values)])).toEqual([
      ["rule:r1", ["FAMILY"]],
      ["rule:r1:always", ["DPI_CATEGORY_4"]],
    ]);
  });

  it("the content filtering switch moves the websites to the content filter rule", () => {
    const rules = pluginRules({
      plugin: "unifi",
      rules: [stored({ values: { FAMILY: true, DPI_CATEGORY_4: true, BLOCKED_WEBSITES: ["a.example"], WEBSITES_CONTENT_FILTER: true } })],
      devices: [],
    });
    expect(rules.map((rule) => [rule.key, Object.keys(rule.values).sort()])).toEqual([
      ["rule:r1", ["BLOCKED_WEBSITES", "FAMILY", "WEBSITES_CONTENT_FILTER"]],
      ["rule:r1:always", ["DPI_CATEGORY_4"]],
    ]);
  });

  it("the content filtering switch with no websites is left out, so it makes no content filter", () => {
    const rules = pluginRules({ plugin: "unifi", rules: [stored({ values: { DPI_CATEGORY_4: true, WEBSITES_CONTENT_FILTER: true } })], devices: [] });
    expect(rules.map((rule) => [rule.key, Object.keys(rule.values)])).toEqual([["rule:r1:always", ["DPI_CATEGORY_4"]]]);
  });
});
