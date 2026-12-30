/**
 * The UniFi Network and CyberSecure filter plugins against the UniFi mock: the conformance cases
 * every plugin must pass, then UniFi's own behaviour, one content filtering policy per schedule entry
 * of a rule, and CyberSecure's categories on the same engine.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryPluginStore } from "@/server/plugin-values";
import { CONTENT_FILTER_CONFORMANCE, type ConformanceFixture } from "@/server/plugins/filter/conformance-cases";
import type { FilterValue, PluginStore, Rule, RulePolicyProblem, RuleSchedule } from "@/server/plugins/filter/plugin";
import { BLOCKED_WEBSITES, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { UNIFI_FILTER_OFFER, unifiFilterBody, UnifiFilterPlugin, unifiProblems, type UnifiFilterObject } from "@/server/plugins/filter/unifi";
import { CYBERSECURE_FILTER_OFFER, cybersecureFilterBody, CyberSecureFilterPlugin, cybersecureProblems } from "@/server/plugins/filter/cybersecure";
import { notOfferedIds } from "@/server/plugins/filter/active";
import { pluginRules, type StoredFilterRule } from "@/server/plugins/filter/plugin-rules";
import type { UnifiPolicyObject, UnifiSite } from "@/server/plugins/filter/unifi-firewall";
import { UnifiHttpError } from "@/server/unifi/errors";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import { inEnglish } from "../helpers/english";

const SITE = "site-1";
const MAC = "02:00:00:00:00:01";
const OTHER_MAC = "02:00:00:00:00:02";

function makeFixture(Base: typeof UnifiFilterPlugin = UnifiFilterPlugin) {
  const client = new MockUnifiClient(createMockUnifiState({}));
  const store = memoryPluginStore();
  const refused = new Map<string, RulePolicyProblem>();
  class Refusing extends Base {
    check(rule: Rule): RulePolicyProblem[] {
      const problem = refused.get(rule.key);
      return [...(problem ? [problem] : []), ...super.check(rule)];
    }
  }
  // One internal zone, with both test devices in the group every case uses.
  const site: UnifiSite = {
    destinationZoneId: "zone-external",
    zoneNames: { "zone-internal": "Internal" },
    devices: [MAC, OTHER_MAC].map((mac) => ({ mac, groupId: "group-1", zoneId: "zone-internal", inScope: true })),
    networks: [],
    networkScope: { manageAllNetworks: true, managedNetworkIds: [] },
    categoryWebsites: {},
    familyfiMac: null,
  };
  const plugin = new Refusing({ client, siteId: SITE, store, site });
  const objectIds = async (prefix = "object:") =>
    (await store.list<UnifiFilterObject>(prefix)).map((row) => row.value.externalId).filter((id): id is string => id !== null);
  const fixture: ConformanceFixture & { client: MockUnifiClient; store: PluginStore } = {
    plugin,
    client,
    store,
    writes: () => client.calls.filter((call) => call.method !== "GET").length,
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
        if (policy.block_list.length > 0) result.BLOCKED_WEBSITES = [...new Set([...((result.BLOCKED_WEBSITES as string[] | undefined) ?? []), ...policy.block_list])].sort();
      }
      // The firewall policies the plugin recorded count too: categories, apps and websites.
      const firewall = new Set((await store.list<UnifiPolicyObject>("policy:")).map((row) => row.value.externalId));
      for (const policy of client.state.policies) {
        const source = policy.source?.trafficFilter as { macAddressFilter?: { macAddresses?: string[] } } | undefined;
        if (!policy.enabled || !firewall.has(policy.id) || !source?.macAddressFilter?.macAddresses?.includes(device.mac)) continue;
        const filter = policy.destination?.trafficFilter as
          | { applicationCategoryFilter?: { applicationCategoryIds: number[] }; applicationFilter?: { applicationIds: number[] }; domainFilter?: { domains: string[] } }
          | undefined;
        for (const id of filter?.applicationCategoryFilter?.applicationCategoryIds ?? []) result[`DPI_CATEGORY_${id}`] = true;
        for (const id of filter?.applicationFilter?.applicationIds ?? []) result[`DPI_APP_${id}`] = true;
        const domains = filter?.domainFilter?.domains ?? [];
        if (domains.length > 0) result.BLOCKED_WEBSITES = [...new Set([...((result.BLOCKED_WEBSITES as string[] | undefined) ?? []), ...domains])].sort();
      }
      return result;
    },
  };
  return fixture;
}

function rule(key: string, values: Record<string, FilterValue>, macs: string[] | (() => string[]) = [MAC], overrides: Partial<Rule> = {}): Rule {
  const items = new Map(CYBERSECURE_FILTER_OFFER.items.map((item) => [item.id, item]));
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
  it("Safe Search without basic filtering or ads is refused, and names basic filtering, then ads, as the fix", async () => {
    const fixture = makeFixture();
    expect(inEnglish(fixture.plugin.check(rule("a", { SAFE_SEARCH: true })))).toEqual([
      { field: "SAFE_SEARCH", message: "UniFi Network needs basic filtering on to use Safe Search.", needs: ["FAMILY", "ADVERTISEMENT"] },
    ]);
    const [outcome] = await fixture.plugin.sync([rule("a", { SAFE_SEARCH: true })]);
    expect(inEnglish(outcome.error)).toBe("UniFi Network needs basic filtering on to use Safe Search.");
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

  /** The next create reaches the gateway, and its answer never arrives. */
  function loseNextCreateAnswer(client: MockUnifiClient) {
    const create = client.createContentFilter.bind(client);
    client.createContentFilter = async (siteId, body) => {
      client.createContentFilter = create;
      await create(siteId, body);
      throw new Error("The answer was lost.");
    };
  }

  it("a create whose answer was lost is found by what was sent, not made twice", async () => {
    const fixture = makeFixture();
    const set = [rule("a", { FAMILY: true })];
    loseNextCreateAnswer(fixture.client);
    expect((await fixture.plugin.sync(set))[0].error).toBe("The answer was lost.");
    expect((await fixture.store.get<UnifiFilterObject>("object:a:0"))!.externalId).toBeNull();
    const writes = fixture.writes();
    expect((await fixture.plugin.sync(set))[0].error).toBeNull();
    expect(fixture.writes()).toBe(writes);
    expect(fixture.client.state.contentFilters).toHaveLength(1);
    const object = (await fixture.store.get<UnifiFilterObject>("object:a:0"))!;
    expect(object.externalId).toBe(fixture.client.state.contentFilters[0]._id);
    expect(object.before).toBeUndefined();
  });

  describe("a create the gateway finishes late", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const set = [rule("a", { FAMILY: true })];
    const ids = (fixture: ReturnType<typeof makeFixture>) => fixture.client.state.contentFilters.map((policy) => policy._id);
    const keys = async (fixture: ReturnType<typeof makeFixture>) => (await fixture.store.list("object:")).map((row) => row.key);

    /** The next create gets no answer and makes its policy only when told to finish; every other one is refused. */
    function slowThenRefused(client: MockUnifiClient) {
      const real = client.createContentFilter.bind(client);
      let finish!: () => Promise<unknown>;
      vi.spyOn(client, "createContentFilter")
        .mockImplementation(async () => {
          throw new UnifiHttpError(400, "POST", "/content-filtering/create", "Refused");
        })
        .mockImplementationOnce(async (siteId, body) => {
          finish = () => real(siteId, body);
          throw new Error("timed out");
        });
      return () => finish();
    }

    it("is taken back for the rule that still wants it while the gateway refuses another", async () => {
      const fixture = makeFixture();
      const finish = slowThenRefused(fixture.client);
      await fixture.plugin.sync(set);
      await fixture.plugin.sync(set);
      await finish();
      const [late] = ids(fixture);
      expect((await fixture.plugin.sync(set))[0].error).toBeNull();
      expect(ids(fixture)).toEqual([late]);
      expect(await keys(fixture)).toEqual(["object:a:0"]);
      expect(await fixture.store.get("object:a:0")).toMatchObject({ externalId: late, error: null });
    });

    it("is never deleted by its old record when the pass that took it back stopped before removing that", async () => {
      const fixture = makeFixture();
      const finish = slowThenRefused(fixture.client);
      await fixture.plugin.sync(set);
      await fixture.plugin.sync(set);
      await finish();
      // Its delete was refused, so the late record holds its id.
      fixture.failNextWrite();
      await expect(fixture.plugin.sync([])).rejects.toThrow();
      vi.spyOn(fixture.store, "remove").mockRejectedValueOnce(new Error("connection terminated"));
      await expect(fixture.plugin.sync(set)).rejects.toThrow("connection terminated");
      expect((await keys(fixture)).length).toBeGreaterThan(1);
      await fixture.plugin.sync(set);
      expect(ids(fixture)).toHaveLength(1);
      expect(await keys(fixture)).toEqual(["object:a:0"]);
    });

    it("stays while its rule is refused, and never carries the refusal", async () => {
      const fixture = makeFixture();
      const finish = slowThenRefused(fixture.client);
      await fixture.plugin.sync(set);
      await fixture.plugin.sync(set);
      await finish();
      fixture.refuse("a", { field: "FAMILY", message: "No." });
      await fixture.plugin.sync(set);
      expect(ids(fixture)).toHaveLength(1);
      const rows = await fixture.store.list<UnifiFilterObject>("object:");
      expect(rows.filter((row) => row.value.error !== null).map((row) => row.key)).toEqual(["object:a:0"]);
    });

    it("is waited for ten minutes, refused rule or not, then its record goes", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T00:00:00Z") });
      const fixture = makeFixture();
      slowThenRefused(fixture.client);
      await fixture.plugin.sync(set);
      await fixture.plugin.sync(set);
      expect(await keys(fixture)).toHaveLength(2);
      fixture.refuse("a", { field: "FAMILY", message: "No." });
      vi.setSystemTime(new Date("2026-01-01T00:09:59Z"));
      await fixture.plugin.sync(set);
      expect(await keys(fixture)).toHaveLength(2);
      vi.setSystemTime(new Date("2026-01-01T00:10:01Z"));
      await fixture.plugin.sync(set);
      expect(await keys(fixture)).toEqual(["object:a:0"]);
    });
  });

  it("an administrator's policy that matches a failed create is never taken or deleted", async () => {
    const fixture = makeFixture();
    const set = [rule("a", { FAMILY: true })];
    // The administrator's policy is exactly what FamilyFi is about to send, and was there first.
    fixture.client.state.contentFilters.push({ _id: "theirs", ...unifiFilterBody(set[0], 0, [MAC]) });
    fixture.failNextWrite();
    await fixture.plugin.sync(set);
    await fixture.plugin.sync(set);
    expect(fixture.client.state.contentFilters).toHaveLength(2);
    expect((await fixture.store.get<UnifiFilterObject>("object:a:0"))!.externalId).not.toBe("theirs");
    await fixture.plugin.sync([]);
    expect(fixture.client.state.contentFilters.map((policy) => policy._id)).toEqual(["theirs"]);
  });

  it("a create the gateway refused adopts nothing, even a matching policy made afterwards", async () => {
    const fixture = makeFixture();
    const set = [rule("a", { FAMILY: true })];
    const create = fixture.client.createContentFilter.bind(fixture.client);
    fixture.client.createContentFilter = async () => {
      fixture.client.createContentFilter = create;
      throw new UnifiHttpError(403, "POST", "/site/default/content-filtering/create", "Forbidden");
    };
    await fixture.plugin.sync(set);
    fixture.client.state.contentFilters.push({ _id: "theirs", ...unifiFilterBody(set[0], 0, [MAC]) });
    await fixture.plugin.sync([]);
    expect(fixture.client.state.contentFilters.map((policy) => policy._id)).toEqual(["theirs"]);
  });

  it("a create whose answer was lost is still deleted when its rule goes before the next sync", async () => {
    const fixture = makeFixture();
    loseNextCreateAnswer(fixture.client);
    await fixture.plugin.sync([rule("a", { FAMILY: true })]);
    expect(fixture.client.state.contentFilters).toHaveLength(1);
    await fixture.plugin.sync([]);
    expect(fixture.client.state.contentFilters).toHaveLength(0);
    expect(await fixture.store.list("object:")).toHaveLength(0);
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

describe("UniFi filter plugin: Block ads", () => {
  it("the offer has Block ads as a privacy switch, off by default", () => {
    expect(inEnglish(UNIFI_FILTER_OFFER.items.find((item) => item.id === "ADVERTISEMENT"))).toMatchObject({
      name: "Block ads",
      description: "Ads on websites and in apps.",
      section: "privacy",
      type: "switch",
      defaultValue: false,
    });
  });

  it("Block ads alone is one policy with the ADVERTISEMENT category", async () => {
    const fixture = makeFixture();
    const [outcome] = await fixture.plugin.sync([rule("a", { ADVERTISEMENT: true })]);
    expect(outcome.error).toBeNull();
    expect(fixture.client.state.contentFilters).toEqual([expect.objectContaining({ categories: ["ADVERTISEMENT"], safe_search: [], block_list: [] })]);
  });

  it("basic filtering and Block ads together send both categories", () => {
    expect(unifiFilterBody(rule("a", { FAMILY: true, ADVERTISEMENT: true }), 0, [MAC]).categories).toEqual(["ADVERTISEMENT", "FAMILY"]);
  });

  it("Safe Search with Block ads needs no basic filtering", async () => {
    const fixture = makeFixture();
    expect(fixture.plugin.check(rule("a", { SAFE_SEARCH: true, ADVERTISEMENT: true }))).toEqual([]);
    const [outcome] = await fixture.plugin.sync([rule("a", { SAFE_SEARCH: true, ADVERTISEMENT: true })]);
    expect(outcome.error).toBeNull();
    expect(fixture.client.state.contentFilters).toEqual([expect.objectContaining({ categories: ["ADVERTISEMENT"], safe_search: ["GOOGLE", "BING", "YOUTUBE"] })]);
  });

  it("Block ads on a whole network is refused", () => {
    const fixture = makeFixture();
    expect(inEnglish(fixture.plugin.check(rule("a", { ADVERTISEMENT: true }, [MAC], { impact: { mode: "networks", networkIds: ["network-1"] } })))).toEqual([
      { field: "impact", message: "UniFi Network can’t use basic filtering, Block ads or Safe Search on a whole network." },
    ]);
  });

  it("turning Block ads off changes the rule's policy, and a rule without ads is left alone", async () => {
    const fixture = makeFixture();
    await fixture.plugin.sync([rule("a", { FAMILY: true, ADVERTISEMENT: true }), rule("b", { FAMILY: true }, [OTHER_MAC])]);
    const [first, second] = fixture.client.state.contentFilters;
    expect(second.categories).toEqual(["FAMILY"]);
    const before = fixture.writes();
    await fixture.plugin.sync([rule("a", { FAMILY: true }), rule("b", { FAMILY: true }, [OTHER_MAC])]);
    // One write: rule a's policy loses ads. Rule b's policy is untouched.
    expect(fixture.writes() - before).toBe(1);
    expect(fixture.client.state.contentFilters.find((policy) => policy._id === first._id)?.categories).toEqual(["FAMILY"]);
    expect(fixture.client.state.contentFilters.find((policy) => policy._id === second._id)).toEqual(second);
  });

  it("a rule without ads sends the body it sent before Block ads existed", () => {
    expect(unifiFilterBody(rule("a", { FAMILY: true, SAFE_SEARCH: true }), 0, [MAC])).toEqual({
      name: "FamilyFi a",
      enabled: true,
      client_macs: [MAC],
      network_ids: [],
      categories: ["FAMILY"],
      allow_list: [],
      block_list: [],
      safe_search: ["GOOGLE", "BING", "YOUTUBE"],
      schedule: { mode: "ALWAYS" },
    });
  });
});

describe("UniFi filter plugin: websites in the content filter", () => {
  const sites = ["b.example", "a.example", "b.example"];

  it("with the switch on, websites go in the content filter's block list and make no firewall policy", async () => {
    const fixture = makeFixture();
    const [outcome] = await fixture.plugin.sync([rule("a", { FAMILY: true, [BLOCKED_WEBSITES]: sites, [WEBSITES_CONTENT_FILTER]: true })]);
    expect(outcome.error).toBeNull();
    expect(fixture.client.state.contentFilters).toEqual([expect.objectContaining({ categories: ["FAMILY"], block_list: ["a.example", "b.example"] })]);
    expect(fixture.client.state.policies).toEqual([]);
  });

  it("with the switch on, websites need basic filtering or ads", async () => {
    const fixture = makeFixture();
    const problem = { field: BLOCKED_WEBSITES, message: "UniFi Network needs basic filtering on to block websites.", needs: ["FAMILY", "ADVERTISEMENT"] };
    expect(inEnglish(fixture.plugin.check(rule("a", { [BLOCKED_WEBSITES]: sites, [WEBSITES_CONTENT_FILTER]: true })))).toEqual([problem]);
    expect(fixture.plugin.check(rule("a", { ADVERTISEMENT: true, [BLOCKED_WEBSITES]: sites, [WEBSITES_CONTENT_FILTER]: true }))).toEqual([]);
    const [outcome] = await fixture.plugin.sync([rule("a", { [BLOCKED_WEBSITES]: sites, [WEBSITES_CONTENT_FILTER]: true })]);
    expect(inEnglish(outcome.error)).toBe(problem.message);
    expect(fixture.writes()).toBe(0);
  });

  it("on a whole network, the network refusal comes before anything is turned on for the websites", () => {
    const fixture = makeFixture();
    const onNetwork: Partial<Rule> = { impact: { mode: "networks", networkIds: ["network-1"] } };
    expect(inEnglish(fixture.plugin.check(rule("a", { [BLOCKED_WEBSITES]: sites, [WEBSITES_CONTENT_FILTER]: true }, [MAC], onNetwork)))).toEqual([
      { field: "impact", message: "UniFi Network can’t use basic filtering, Block ads or Safe Search on a whole network." },
    ]);
  });

  it("turning the switch on keeps the websites' firewall policy until the content filter is written", async () => {
    const fixture = makeFixture();
    await fixture.plugin.sync([rule("a", { [BLOCKED_WEBSITES]: sites })]);
    expect(fixture.client.state.policies).toHaveLength(1);

    const moved = rule("a", { FAMILY: true, [BLOCKED_WEBSITES]: sites, [WEBSITES_CONTENT_FILTER]: true });
    fixture.failNextWrite();
    const [failed] = await fixture.plugin.sync([moved]);
    expect(failed.error).not.toBeNull();
    expect(fixture.client.state.contentFilters).toEqual([]);
    expect(fixture.client.state.policies).toHaveLength(1);

    const [outcome] = await fixture.plugin.sync([moved]);
    expect(outcome.error).toBeNull();
    expect(fixture.client.state.contentFilters).toEqual([expect.objectContaining({ block_list: ["a.example", "b.example"] })]);
    expect(fixture.client.state.policies).toEqual([]);
  });

  it("with the switch off, websites stay a firewall policy and need nothing", async () => {
    const fixture = makeFixture();
    expect(fixture.plugin.check(rule("a", { [BLOCKED_WEBSITES]: sites }))).toEqual([]);
    const [outcome] = await fixture.plugin.sync([rule("a", { [BLOCKED_WEBSITES]: sites })]);
    expect(outcome.error).toBeNull();
    expect(fixture.client.state.contentFilters).toEqual([]);
    expect(fixture.client.state.policies).toHaveLength(1);
  });
});

describe("content filter conformance: CyberSecure", () => {
  for (const conformanceCase of CONTENT_FILTER_CONFORMANCE.filter((each) => each.applies(CYBERSECURE_FILTER_OFFER))) {
    // CyberSecure is UniFi's engine with more items: its own class, run through the same fixture.
    it(conformanceCase.name, () => conformanceCase.run(makeFixture(CyberSecureFilterPlugin as unknown as typeof UnifiFilterPlugin)));
  }
});

describe("CyberSecure filter plugin", () => {
  it("offers UniFi Network's items and CyberSecure's categories, each once", () => {
    const ids = CYBERSECURE_FILTER_OFFER.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining([...UNIFI_FILTER_OFFER.items.map((item) => item.id), "GAMBLING", "PHISHING", "SOCIAL_NETWORKS"]));
    expect(CYBERSECURE_FILTER_OFFER.items.length - UNIFI_FILTER_OFFER.items.length).toBe(114);
    expect(CYBERSECURE_FILTER_OFFER.name).toBe("CyberSecure");
  });

  it("sends its categories in the policy, and lets one stand in for basic filtering with Safe Search", () => {
    const body = cybersecureFilterBody(rule("a", { GAMBLING: true, FAMILY: true, SAFE_SEARCH: true }), 0, [MAC]);
    expect(body.categories).toEqual(["FAMILY", "GAMBLING"]);
    expect(inEnglish(cybersecureProblems(rule("a", { GAMBLING: true, SAFE_SEARCH: true })))).toEqual([]);
    expect(inEnglish(cybersecureProblems(rule("a", { SAFE_SEARCH: true }))[0].message)).toBe("CyberSecure needs basic filtering on to use Safe Search.");
  });

  it("UniFi Network doesn't offer CyberSecure's categories, and its policy body is unchanged", () => {
    expect(unifiProblems(rule("a", { GAMBLING: true })).length).toBeGreaterThan(0);
    expect(unifiFilterBody(rule("a", { FAMILY: true }), 0, [MAC])).toEqual(cybersecureFilterBody(rule("a", { FAMILY: true }), 0, [MAC]));
  });

  it("a selection only another plugin offers is kept and not offered; one no plugin knows is not", () => {
    expect(notOfferedIds({ FAMILY: true, GAMBLING: true, NOT_A_THING: true }, "unifi")).toEqual(["GAMBLING"]);
    expect(notOfferedIds({ FAMILY: true, GAMBLING: true }, "cybersecure")).toEqual([]);
  });

  it("a rule whose only selections aren't offered gives UniFi Network no content filter; a mixed one sends the rest", () => {
    const stored = (id: string, values: Record<string, FilterValue>): StoredFilterRule => ({
      id, name: id, useGeneratedName: false, enabled: true, paused: false, scope: "group", groupIds: ["group-1"], networkIds: [],
      liftedGroupIds: [], liftedMacs: [], mode: "always", windows: [], rows: {}, values,
    });
    const given = pluginRules({ plugin: "unifi", rules: [stored("only", { GAMBLING: true }), stored("mixed", { FAMILY: true, GAMBLING: true })], devices: [] });
    expect(given.map((each) => each.ruleId)).toEqual(["mixed"]);
    expect(Object.keys(given[0].values)).toEqual(["FAMILY"]);
    // Under CyberSecure both have their policy.
    expect(pluginRules({ plugin: "cybersecure", rules: [stored("only", { GAMBLING: true })], devices: [] }).map((each) => each.ruleId)).toEqual(["only"]);
  });
});
