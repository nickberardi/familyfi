/**
 * The content filter plugin standard's conformance suite against FamilyFi's mock plugin on the
 * mock UniFi gateway: every plugin case (P1 to P30) and the core cases that exist so far. The mock
 * plugin declares no unsupported feature, so it must pass every case with no skip.
 */

import { describe, expect, it } from "vitest";
import { CORE_CASES } from "@/server/filters/conformance/core-cases";
import { createMockPluginFixture } from "@/server/filters/plugins/mock/plugin";
import { entry, Harness, PLUGIN_ROUTES, throughRoute } from "@/server/filters/conformance/harness";
import { PLUGIN_CASES, runPluginCase, SKIPS } from "@/server/filters/conformance/plugin-cases";
import { CONTENT_FILTER_GAP_MS, createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import type { ContentPolicyWrite } from "@/server/unifi/types";

describe("content filter plugin cases: mock plugin", () => {
  it("has every case of the standard, P1 to P30", () => {
    expect(PLUGIN_CASES.map((item) => item.id)).toEqual(Array.from({ length: 30 }, (_, index) => `P${index + 1}`));
  });

  // Directly, as its own version 2 provider, and as version 1 through the adapter (issue 618).
  for (const route of PLUGIN_ROUTES) {
    for (const pluginCase of PLUGIN_CASES) {
      it(`${route} ${pluginCase.id}: ${pluginCase.title}`, async () => {
        expect(await runPluginCase(pluginCase, throughRoute(createMockPluginFixture(), route))).toEqual({ id: pluginCase.id, status: "passed" });
      });
    }
  }
});

describe("content filter core cases: mock plugin and mock gateway", () => {
  for (const route of PLUGIN_ROUTES) {
    for (const coreCase of CORE_CASES) {
      it(`${route} ${coreCase.id}: ${coreCase.title}`, () => coreCase.run(throughRoute(createMockPluginFixture(), route)));
    }
  }
});

describe("mock gateway content filter enforcement", () => {
  const SITE = "11111111-1111-4111-8111-111111111111";
  const MAC = "02:00:00:00:00:21";
  let now = new Date("2027-01-12T17:00:00Z");
  const gateway = () =>
    new MockUnifiClient(
      createMockUnifiState({
        sites: [{ id: SITE, internalReference: "default", name: "Test" }],
        siteTimezone: "America/New_York",
        contentDomainCategories: { "ads.example": ["ADVERTISEMENT"] },
        clock: () => now,
      }),
    );
  const policy = (overrides: Partial<ContentPolicyWrite> = {}): ContentPolicyWrite => ({
    name: "Test",
    enabled: true,
    client_macs: [MAC],
    network_ids: [],
    categories: ["ADVERTISEMENT"],
    allow_list: [],
    block_list: ["blocked.example"],
    safe_search: [],
    schedule: { mode: "ALWAYS" },
    ...overrides,
  });
  const later = (ms: number) => new Date(now.getTime() + ms);

  it("answers a block with 0.0.0.0 and TTL 3600, after the gap a write opens", async () => {
    now = new Date("2027-01-12T17:00:00Z");
    const client = gateway();
    const created = await client.createContentPolicy(SITE, policy());
    expect(client.resolve(MAC, "www.blocked.example", later(CONTENT_FILTER_GAP_MS - 1))).toEqual({ blocked: false });
    expect(client.resolve(MAC, "www.blocked.example", later(CONTENT_FILTER_GAP_MS))).toEqual({ blocked: true, address: "0.0.0.0", ttl: 3600, policyId: created._id });
    expect(client.resolve(MAC, "ads.example", later(CONTENT_FILTER_GAP_MS)).blocked).toBe(true);
    expect(client.resolve("02:00:00:00:00:22", "blocked.example", later(CONTENT_FILTER_GAP_MS)).blocked).toBe(false);
  });

  it("lets a policy's allow list beat its own block, never another policy's, and a write to one lapses both", async () => {
    now = new Date("2027-01-12T17:00:00Z");
    const client = gateway();
    await client.createContentPolicy(SITE, policy({ allow_list: ["ads.example"] }));
    expect(client.resolve(MAC, "ads.example", later(10_000)).blocked).toBe(false);
    now = later(60_000);
    await client.createContentPolicy(SITE, policy({ block_list: [], name: "Other" }));
    expect(client.resolve(MAC, "blocked.example", later(1_000)).blocked).toBe(false);
    expect(client.resolve(MAC, "ads.example", later(10_000)).blocked).toBe(true);
  });

  it("enforces an all-day weekly policy on its days only, and lists NAT rules", async () => {
    now = new Date("2027-01-12T17:00:00Z");
    const client = gateway();
    client.state.natRules = [{ _id: "nat-1", enabled: true, type: "DNAT", destination_filter: { port: "53" } }];
    await client.createContentPolicy(SITE, policy({ schedule: { mode: "EVERY_WEEK", repeat_on_days: ["tue"], time_all_day: true } }));
    expect(client.resolve(MAC, "blocked.example", later(60_000)).blocked).toBe(true);
    expect(client.resolve(MAC, "blocked.example", new Date("2027-01-13T17:00:00Z")).blocked).toBe(false);
    expect(await client.listNatRules(SITE)).toEqual(client.state.natRules);
    expect(await client.getGatewaySignatureType(SITE)).toBeNull();
  });

  it("enforces a switched-off policy never, and an overnight window only inside it", async () => {
    now = new Date("2027-01-12T17:00:00Z");
    const client = gateway();
    await client.createContentPolicy(SITE, policy({ enabled: false }));
    expect(client.resolve(MAC, "blocked.example", later(60_000)).blocked).toBe(false);
    await client.createContentPolicy(SITE, policy({ schedule: { mode: "EVERY_WEEK", repeat_on_days: ["tue"], time_all_day: false, time_range_start: "21:00", time_range_end: "07:00" } }));
    expect(client.resolve(MAC, "blocked.example", new Date("2027-01-13T03:00:00Z")).blocked).toBe(true); // Tue 22:00 local
    expect(client.resolve(MAC, "blocked.example", new Date("2027-01-13T11:30:00Z")).blocked).toBe(true); // Wed 06:30 local
    expect(client.resolve(MAC, "blocked.example", new Date("2027-01-13T12:30:00Z")).blocked).toBe(false); // Wed 07:30 local
  });
});

describe("plugin case skips", () => {
  const skipped = PLUGIN_CASES.filter((item) => item.skip === "deny_sites" || item.skip === "allow_sites");

  it("skips website cases for a plugin that declares them unsupported, once plan() refuses them by name", async () => {
    for (const pluginCase of skipped) {
      const outcome = await runPluginCase(pluginCase, createMockPluginFixture(undefined, { unsupported: ["sites.deny", "sites.allow"] }));
      expect(outcome).toEqual({ id: pluginCase.id, status: "skipped", reason: SKIPS[pluginCase.skip!].why });
    }
  });

  it("fails a skipped case whose feature plan() drops silently", async () => {
    const fixture = createMockPluginFixture(undefined, { unsupported: ["sites.deny"] });
    const silent = new Proxy(fixture.plugin, {
      get(target, property, receiver) {
        if (property === "plan") return (entries: Parameters<typeof target.plan>[0]) => ({ ...target.plan(entries), refused: [] });
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await expect(runPluginCase(PLUGIN_CASES.find((item) => item.id === "P3")!, { ...fixture, plugin: silent })).rejects.toThrow(/refused by name/);
  });
});

describe("conformance harness", () => {
  it("adopts a lost create and then updates it when the entry changed in between", async () => {
    const fixture = createMockPluginFixture();
    const harness = new Harness(fixture);
    fixture.fail({ kind: "unreachable", method: "createContentPolicy", after: true });
    await expect(harness.sync([entry(fixture.groups.kids, { picks: ["FAMILY"] })])).rejects.toThrow();
    fixture.fail(null);
    const lost = (await fixture.plugin.list())[0]!;
    const result = await harness.sync([entry(fixture.groups.kids, { picks: ["FAMILY", "GAMBLING"] })]);
    expect(result).toMatchObject({ created: [], updated: [lost.id] });
    expect((await fixture.plugin.list()).map((object) => object.id)).toEqual([lost.id]);
  });
});
