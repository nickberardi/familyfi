/**
 * The UniFi filter plugin against the UniFi mock: the conformance cases every plugin must pass,
 * then UniFi's own behaviour, one content filtering policy per schedule entry of a rule.
 */

import { describe, expect, it } from "vitest";
import { memoryPluginStore } from "@/server/plugin-values";
import { CONTENT_FILTER_CONFORMANCE, type ConformanceFixture } from "@/server/plugins/filter/conformance-cases";
import type { FilterValue, PluginStore, Rule, RulePolicyProblem, RuleSchedule } from "@/server/plugins/filter/plugin";
import { UNIFI_FILTER_OFFER, UnifiFilterPlugin, type UnifiFilterObject } from "@/server/plugins/filter/unifi";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";

const SITE = "site-1";
const MAC = "02:00:00:00:00:01";
const OTHER_MAC = "02:00:00:00:00:02";

function makeFixture() {
  const client = new MockUnifiClient(createMockUnifiState({}));
  const store = memoryPluginStore();
  const refused = new Map<string, RulePolicyProblem>();
  class Refusing extends UnifiFilterPlugin {
    check(rule: Rule): RulePolicyProblem[] {
      const problem = refused.get(rule.key);
      return [...(problem ? [problem] : []), ...super.check(rule)];
    }
  }
  const plugin = new Refusing({ client, siteId: SITE, store });
  const objectIds = async (prefix = "object:") =>
    (await store.list<UnifiFilterObject>(prefix)).map((row) => row.value.externalId).filter((id): id is string => id !== null);
  const fixture: ConformanceFixture & { client: MockUnifiClient; store: PluginStore } = {
    plugin,
    client,
    store,
    writes: () => client.calls.filter((call) => call.method !== "GET" && call.path.includes("content-filtering")).length,
    addForeign: async () => {
      const id = `foreign-${client.state.contentFilters.length}`;
      client.state.contentFilters.push({
        _id: id, name: "Someone else’s filter", enabled: true, client_macs: [MAC], network_ids: [], categories: ["FAMILY"],
        allow_list: [], block_list: [], safe_search: [], schedule: { mode: "ALWAYS" },
      });
      return { stillThere: async () => client.state.contentFilters.some((policy) => policy._id === id) };
    },
    deleteOutside: async (key) => {
      const ids = new Set(await objectIds(`object:${key}:`));
      client.state.contentFilters = client.state.contentFilters.filter((policy) => !ids.has(policy._id));
    },
    failNextWrite: () => {
      client.failNextContentFilterWrite = true;
    },
    refuse: (key, problem) => refused.set(key, problem),
    effective: async (device) => {
      const ids = new Set(await objectIds());
      const result: Record<string, FilterValue> = {};
      for (const policy of client.state.contentFilters) {
        if (!policy.enabled || !ids.has(policy._id) || !policy.client_macs.includes(device.mac)) continue;
        for (const category of policy.categories) result[category] = true;
        if (policy.safe_search.length > 0) result.SAFE_SEARCH = true;
      }
      return result;
    },
  };
  return fixture;
}

function rule(key: string, values: Record<string, boolean>, macs: string[] | (() => string[]) = [MAC], overrides: Partial<Rule> = {}): Rule {
  const items = new Map(UNIFI_FILTER_OFFER.items.map((item) => [item.id, item]));
  return {
    key,
    ruleId: key,
    name: key,
    enabled: true,
    impact: { mode: "groups", groupIds: ["group-1"] },
    schedule: [{ mode: "always" }],
    values: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { ...items.get(id)!, value }])),
    devicesImpacted: async () => (typeof macs === "function" ? macs() : macs),
    ...overrides,
  };
}

const weekly = (days: number[]): RuleSchedule => ({ mode: "weekly", days, time: { start: "20:00", end: "07:00" } });

describe("content filter conformance: UniFi", () => {
  // A case that doesn't apply to this offer isn't registered: the runner counts a skip as a failure.
  for (const conformanceCase of CONTENT_FILTER_CONFORMANCE.filter((each) => each.applies(UNIFI_FILTER_OFFER))) {
    it(conformanceCase.name, () => conformanceCase.run(makeFixture()));
  }
});

describe("UniFi filter plugin", () => {
  it("Safe Search without basic filtering is refused, and names basic filtering as the fix", async () => {
    const fixture = makeFixture();
    expect(fixture.plugin.check(rule("a", { SAFE_SEARCH: true }))).toEqual([
      { field: "SAFE_SEARCH", message: "UniFi Network needs basic filtering on to use Safe Search.", needs: ["FAMILY"] },
    ]);
    const [outcome] = await fixture.plugin.sync([rule("a", { SAFE_SEARCH: true })]);
    expect(outcome.error).toBe("UniFi Network needs basic filtering on to use Safe Search.");
    expect(fixture.writes()).toBe(0);
  });

  it("a rule becomes one policy with its devices, FAMILY, all three search engines, and a weekly schedule", async () => {
    const fixture = makeFixture();
    await fixture.plugin.sync([rule("a", { FAMILY: true, SAFE_SEARCH: true }, [OTHER_MAC.toUpperCase(), MAC], { name: "Homework", schedule: [weekly([1, 3])] })]);
    expect(fixture.client.state.contentFilters).toEqual([
      expect.objectContaining({
        name: "FamilyFi Homework",
        enabled: true,
        client_macs: [MAC, OTHER_MAC],
        categories: ["FAMILY"],
        safe_search: ["GOOGLE", "BING", "YOUTUBE"],
        schedule: { mode: "EVERY_WEEK", repeat_on_days: ["mon", "wed"], time_all_day: false, time_range_start: "20:00", time_range_end: "07:00" },
      }),
    ]);
  });

  it("a rule with two schedule entries becomes two policies, and losing one entry deletes one", async () => {
    const fixture = makeFixture();
    const both = rule("a", { FAMILY: true }, [MAC], { name: "Homework", schedule: [weekly([1]), weekly([2])] });
    await fixture.plugin.sync([both]);
    expect(fixture.client.state.contentFilters.map((policy) => policy.name).sort()).toEqual(["FamilyFi Homework – 1", "FamilyFi Homework – 2"]);
    await fixture.plugin.sync([{ ...both, schedule: [weekly([1])] }]);
    expect(fixture.client.state.contentFilters.map((policy) => policy.name)).toEqual(["FamilyFi Homework"]);
    expect((await fixture.store.list("object:")).map((row) => row.key)).toEqual(["object:a:0"]);
  });

  it("a rule whose groups have no device left loses its policy, and gets it back with a device", async () => {
    const fixture = makeFixture();
    const macs = [MAC];
    const set = [rule("a", { FAMILY: true }, () => macs)];
    await fixture.plugin.sync(set);
    macs.length = 0;
    const [outcome] = await fixture.plugin.sync(set);
    expect(outcome.error).toBeNull();
    expect(fixture.client.state.contentFilters).toHaveLength(0);
    expect(await fixture.plugin.plan(set)).toEqual([]);
    macs.push(OTHER_MAC);
    await fixture.plugin.sync(set);
    expect(fixture.client.state.contentFilters.map((policy) => policy.client_macs)).toEqual([[OTHER_MAC]]);
  });

  it("a device that joins the rule's group is added to its policy at the next sync", async () => {
    const fixture = makeFixture();
    const macs = [MAC];
    const set = [rule("a", { FAMILY: true }, () => macs)];
    await fixture.plugin.sync(set);
    macs.push(OTHER_MAC);
    await fixture.plugin.sync(set);
    expect(fixture.client.state.contentFilters[0].client_macs).toEqual([MAC, OTHER_MAC]);
  });

  it("a failed create is reported on its rule, the other rule applies, and the next sync finishes", async () => {
    const fixture = makeFixture();
    const set = [rule("a", { FAMILY: true }), rule("b", { FAMILY: true }, [OTHER_MAC])];
    fixture.failNextWrite();
    const outcomes = await fixture.plugin.sync(set);
    expect(outcomes.map((outcome) => outcome.error)).toEqual(["UniFi POST /site/default/content-filtering/create failed with HTTP 500: The mock refused the write.", null]);
    const again = await fixture.plugin.sync(set);
    expect(again.map((outcome) => outcome.error)).toEqual([null, null]);
    expect(fixture.client.state.contentFilters).toHaveLength(2);
  });

  it("a create whose answer was lost is found by what was sent, not made twice", async () => {
    const fixture = makeFixture();
    const set = [rule("a", { FAMILY: true })];
    await fixture.plugin.sync(set);
    const object = (await fixture.store.get<UnifiFilterObject>("object:a:0"))!;
    await fixture.store.set("object:a:0", { ...object, externalId: null });
    const writes = fixture.writes();
    await fixture.plugin.sync(set);
    expect(fixture.writes()).toBe(writes);
    expect(fixture.client.state.contentFilters).toHaveLength(1);
    expect((await fixture.store.get<UnifiFilterObject>("object:a:0"))!.externalId).toBe(object.externalId);
  });

  it("a policy changed in UniFi Network is put back", async () => {
    const fixture = makeFixture();
    const set = [rule("a", { FAMILY: true })];
    await fixture.plugin.sync(set);
    fixture.client.state.contentFilters[0].client_macs = [OTHER_MAC];
    expect((await fixture.plugin.plan(set)).map((change) => change.change)).toEqual(["changed"]);
    await fixture.plugin.sync(set);
    expect(fixture.client.state.contentFilters[0].client_macs).toEqual([MAC]);
  });

  it("a household with no filters and no objects makes no content filtering call", async () => {
    const fixture = makeFixture();
    expect(await fixture.plugin.sync([])).toEqual([]);
    expect(await fixture.plugin.plan([])).toEqual([]);
    expect(fixture.client.calls).toEqual([]);
  });

  it("the name is cut to 64 characters", async () => {
    const fixture = makeFixture();
    await fixture.plugin.sync([rule("a", { FAMILY: true }, [MAC], { name: "x".repeat(80) })]);
    expect(fixture.client.state.contentFilters[0].name).toBe(`FamilyFi ${"x".repeat(80)}`.slice(0, 64));
  });
});
