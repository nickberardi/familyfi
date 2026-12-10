/**
 * The UniFi content filter plugin against the content filter plugin standard: every plugin case
 * (P1 to P31) and the core cases so far, on the mock UniFi gateway, for UniFi and UniFi CyberSecure,
 * plus each one's catalog and the
 * firewall side that carries FamilyFi's rules today (one object per rule per group).
 */

import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { CORE_CASES } from "@/server/filters/conformance/core-cases";
import { entry, Harness, PLUGIN_ROUTES, throughRoute } from "@/server/filters/conformance/harness";
import { PLUGIN_CASES, runPluginCase, SKIPS } from "@/server/filters/conformance/plugin-cases";
import { createMockPluginFixture } from "@/server/filters/plugins/mock/plugin";
import {
  categoryName,
  CONTENT_KIND,
  FIREWALL_KIND,
  memoryOwnership,
  ruleEntries,
  UNIFI_BASIC_OFFER,
  UNIFI_CYBERSECURE_OFFER,
  UNIFI_CYBERSECURE_PLUGIN_ID,
  UNIFI_PLUGIN_ID,
  unifiOfferOf,
  type UnifiOffer,
  UnifiFilterPlugin,
  type UnifiOwnership,
  type UnifiTopology,
} from "@/server/filters/plugins/unifi/plugin";
import { NETWORK_GROUP_KEY, plannedRuleKey, type PlanRule } from "@/server/unifi/plan-rules";
import { UnifiHttpError } from "@/server/unifi/errors";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import type { GroupRef } from "@/server/filters/plugin";
import type { UnifiClient } from "@/server/unifi/client";

/** The mock gateway with a UniFi plugin, its targets only the categories that plugin offers. */
const unifiFixture = (options: { offer?: UnifiOffer; ownership?: UnifiOwnership } = {}) => {
  const offer = options.offer ?? UNIFI_CYBERSECURE_OFFER;
  const fixture = createMockPluginFixture(undefined, {
    plugin: ({ api, siteId, timezone }) => new UnifiFilterPlugin({ client: api, siteId, timezone, ownership: options.ownership ?? memoryOwnership(), hosts: ["127.0.0.1"], offer }),
  });
  return { ...fixture, targets: Object.fromEntries(Object.entries(fixture.targets).filter(([key]) => offer.offers(key))) };
};

// Both first-party UniFi plugins pass the standard on the mock gateway: UniFi with its basic catalog, CyberSecure with every category.
for (const offer of [UNIFI_BASIC_OFFER, UNIFI_CYBERSECURE_OFFER]) {
  describe(`content filter plugin cases: ${offer.id}`, () => {
    // Directly, as its own version 2 provider, and as version 1 through the adapter (issue 618).
    for (const route of PLUGIN_ROUTES) {
      for (const pluginCase of PLUGIN_CASES) {
        it(`${route} ${pluginCase.id}: ${pluginCase.title}`, async () => {
          const outcome = await runPluginCase(pluginCase, throughRoute(unifiFixture({ offer }), route));
          // The one skip, from the closed list: UniFi can't say which policy answered a lookup.
          if (pluginCase.id === "P27") expect(outcome).toEqual({ id: "P27", status: "skipped", reason: SKIPS.explain.why });
          else expect(outcome).toEqual({ id: pluginCase.id, status: "passed" });
        });
      }
    }
  });

  describe(`content filter core cases: ${offer.id} and mock gateway`, () => {
    for (const route of PLUGIN_ROUTES) {
      for (const coreCase of CORE_CASES) {
        it(`${route} ${coreCase.id}: ${coreCase.title}`, () => coreCase.run(throughRoute(unifiFixture({ offer }), route)));
      }
    }
  });
}

describe("UniFi plugin ownership", () => {
  it("deregisters an object whose create answer was lost and never adopted, and nothing else", async () => {
    const fixture = unifiFixture();
    const harness = new Harness(fixture);
    const parent = await fixture.parentObject();
    fixture.fail({ kind: "unreachable", method: "createContentPolicy", after: true });
    await expect(harness.sync([entry(fixture.groups.kids, { picks: ["FAMILY"] })])).rejects.toThrow();
    fixture.fail(null);
    expect((await fixture.plugin.list()).length).toBe(2);
    await fixture.plugin.deregister({ code: "deregister", serviceText: "FamilyFi: service switched off", changeId: "deregister" });
    expect((await fixture.plugin.list()).map((object) => object.id)).toEqual([parent]);
  });

  it("records a refused create as having made nothing, and forgets an object already gone", async () => {
    const ownership = memoryOwnership();
    const fixture = unifiFixture({ ownership });
    const harness = new Harness(fixture);
    const [planned] = (await harness.plan([entry(fixture.groups.kids, { picks: [] , sites: { deny: ["blocked.example"] } })])).policies;
    const tooLong = { ...planned!, body: { ...planned!.body, name: "x".repeat(65) } };
    await expect(fixture.plugin.create(tooLong)).rejects.toBeInstanceOf(UnifiHttpError);
    expect(await ownership.pending()).toEqual([]);
    const created = await fixture.plugin.create(planned!);
    await fixture.tamper(created.id, (body) => body);
    await fixture.plugin.remove(created.id, { code: "sync", serviceText: "x", changeId: "1" });
    // Removing it again finds it gone, which is what removing wanted.
    await fixture.plugin.remove(created.id, { code: "sync", serviceText: "x", changeId: "2" });
    expect(await ownership.owned()).toEqual([]);
  });

  it("deregisters an object it updated, and forgets one already gone from the gateway", async () => {
    const ownership = memoryOwnership();
    const fixture = unifiFixture({ ownership });
    const harness = new Harness(fixture);
    await harness.sync([entry(fixture.groups.kids, { picks: ["FAMILY"] }), entry(fixture.groups.teens, { picks: ["FAMILY"] })]);
    const [gone] = [...harness.record.values()];
    await ownership.claim(gone!, "content");
    // Claiming an object it never made records it as its own.
    await ownership.claim("adopted-elsewhere", "content");
    expect(await ownership.owned()).toContainEqual({ id: "adopted-elsewhere", kind: "content" });
    const site = "11111111-1111-4111-8111-111111111111";
    await (fixture.plugin as UnifiFilterPlugin)["options"].client.deleteContentPolicy(site, gone!);
    await fixture.plugin.deregister({ code: "deregister", serviceText: "off", changeId: "d" });
    expect(await fixture.plugin.list()).toEqual([]);
    expect(await ownership.owned()).toEqual([]);
  });
});

describe("UniFi plugin catalog and tier", () => {
  const SITE = "11111111-1111-4111-8111-111111111111";
  const gateway = (signatureType: string | null) =>
    new MockUnifiClient(
      createMockUnifiState({
        sites: [{ id: SITE, internalReference: "default", name: "Test" }],
        contentCategories: ["FAMILY", "ADVERTISEMENT", "GAMBLING", "SOCIAL_NETWORKS", "MALWARE", "WORK_FROM_HOME"],
        signatureType,
      }),
    );
  const plugin = (signatureType: string | null, offer: UnifiOffer = UNIFI_CYBERSECURE_OFFER, manageUrl?: string) =>
    new UnifiFilterPlugin({ client: gateway(signatureType), siteId: SITE, timezone: "America/New_York", ownership: memoryOwnership(), hosts: ["127.0.0.1"], offer, manageUrl });

  it("is two plugins by id, neither checking the gateway's subscription", async () => {
    expect([plugin("ET", UNIFI_BASIC_OFFER).id, plugin("ET").id]).toEqual([UNIFI_PLUGIN_ID, UNIFI_CYBERSECURE_PLUGIN_ID]);
    expect([unifiOfferOf(UNIFI_PLUGIN_ID), unifiOfferOf(UNIFI_CYBERSECURE_PLUGIN_ID), unifiOfferOf("familyfi.nextdns")]).toEqual([UNIFI_BASIC_OFFER, UNIFI_CYBERSECURE_OFFER, null]);
    // No silent fallback: CyberSecure offers its categories whatever the gateway says; Checkup names a missing subscription.
    for (const signature of ["ETPRO", "ET", null]) expect(await plugin(signature).status()).toEqual({ kind: "ok" });
    expect((await plugin("ET").catalog()).some((item) => item.key === "GAMBLING")).toBe(true);
  });

  it("offers the basic categories in UniFi and every category in CyberSecure, in FamilyFi's names and groups", async () => {
    const keys = async (offer: UnifiOffer) => (await plugin(null, offer).catalog()).filter((item) => !item.key.startsWith("slot:")).map((item) => item.key);
    expect(await keys(UNIFI_BASIC_OFFER)).toEqual(["FAMILY", "ADVERTISEMENT", "safe_search.search", "safe_search.youtube", "sites.deny", "sites.allow", "workarounds"]);
    const full = await plugin(null).catalog();
    expect(full.find((item) => item.key === "FAMILY")).toEqual({ key: "FAMILY", area: "parental", name: "Adult content", sensitive: true });
    expect(full.find((item) => item.key === "SOCIAL_NETWORKS")).toEqual({ key: "SOCIAL_NETWORKS", area: "more", name: "Social networks" });
    expect(full.find((item) => item.key === "MALWARE")?.area).toBe("security");
    expect(full.find((item) => item.key === "ADVERTISEMENT")?.area).toBe("privacy");
    expect(full.find((item) => item.key === "WORK_FROM_HOME")).toEqual({ key: "WORK_FROM_HOME", area: "more", name: "Work from home" });
    expect(full.find((item) => item.key === "sites.deny")?.requires).toMatchObject({ anyOf: ["FAMILY", "ADVERTISEMENT"], default: "FAMILY" });
    expect(full.filter((item) => item.key.startsWith("slot:")).map((item) => item.name)).toEqual(["Video", "Social", "Gaming", "VPN", "Messaging"]);
    expect(categoryName("GAMBLING")).toBe("Gambling");
  });

  it("lists the gateway's app categories and apps, and still answers when it can't read them", async () => {
    const client = gateway("ETPRO");
    client.listDpiCategories = async () => [{ id: 4, name: "Media streaming services" }, { id: 13, name: "Shopping" }];
    client.listDpiApplications = async () => {
      throw new Error("unreachable");
    };
    const items = await new UnifiFilterPlugin({ client, siteId: SITE, timezone: "UTC", ownership: memoryOwnership(), hosts: [] }).catalog();
    // A curated slot's category is offered once, as the slot (`slot:video`), never again as `dpi:4`.
    expect(items.filter((item) => item.key.startsWith("dpi:") || item.key.startsWith("app:"))).toEqual([{ key: "dpi:13", area: "more", name: "Shopping" }]);
    expect(items.some((item) => item.key === "slot:video")).toBe(true);
  });

  it("lists the gateway's apps when it can't read its app categories", async () => {
    const client = gateway("ETPRO");
    client.listDpiCategories = async () => {
      throw new Error("unreachable");
    };
    client.listDpiApplications = async () => [{ id: 12, name: "Example app" }];
    const items = await new UnifiFilterPlugin({ client, siteId: SITE, timezone: "UTC", ownership: memoryOwnership(), hosts: [] }).catalog();
    expect(items.filter((item) => item.key.startsWith("dpi:") || item.key.startsWith("app:"))).toEqual([{ key: "app:12", area: "more", name: "Example app" }]);
  });

  it("plans a window on some days as a weekly schedule, and refuses one in another time zone", async () => {
    const unifi = plugin("ETPRO");
    await unifi.catalog();
    const group = { id: "g", devices: [{ id: "d", mac: "02:00:00:00:00:01" }], networkIds: [] };
    const weekdays = { kind: "window" as const, days: [5, 1, 1], start: "18:00", end: "20:00", timezone: "America/New_York" };
    const { policies } = unifi.plan([entry(group, { picks: ["FAMILY"], window: "evening", schedule: weekdays })]);
    expect((policies[0]!.body as { schedule: unknown }).schedule).toEqual({ mode: "EVERY_WEEK", repeat_on_days: ["mon", "fri"], time_all_day: false, time_range_start: "18:00", time_range_end: "20:00" });
    const elsewhere = unifi.plan([entry(group, { picks: ["FAMILY"], window: "evening", schedule: { ...weekdays, timezone: "Europe/London" } })]);
    expect(elsewhere.policies).toEqual([]);
    expect(elsewhere.refused).toEqual([expect.objectContaining({ code: "unsupported", text: expect.stringContaining("Europe/London") })]);
  });

  it("refuses apps in a content entry by name, links to the console only when it knows where, and plans nothing for an empty group", async () => {
    const unifi = plugin("ETPRO", undefined, "https://192.0.2.1/network/default/settings/security");
    await unifi.catalog();
    const group = { id: "g", devices: [{ id: "d", mac: "02:00:00:00:00:01" }], networkIds: [] };
    const { refused, policies } = unifi.plan([entry(group, { picks: ["FAMILY", "app:12"] }), entry({ id: "empty", devices: [], networkIds: [] }, { picks: ["FAMILY"] })]);
    expect(refused).toEqual([expect.objectContaining({ pick: "app:12", code: "unsupported" })]);
    expect(policies.map((policy) => [policy.kind, policy.key])).toEqual([[CONTENT_KIND, entry(group).key]]);
    expect(unifi.manage("home")).toMatchObject({ url: "https://192.0.2.1/network/default/settings/security" });
    expect(unifi.manage("object")).toBeNull();
    expect(plugin("ETPRO").manage("home")).toBeNull();
  });
});

describe("UniFi plugin firewall objects: FamilyFi's rules, one object per rule per group", () => {
  const SITE = "11111111-1111-4111-8111-111111111111";
  const device = (mac: string, groupId: string, zoneId = "zone-1") => ({ mac, assignment: AssignmentState.assigned, groupId, zoneId, inScope: true });
  const topology: UnifiTopology = {
    destinationZoneId: "ext",
    zoneNames: { "zone-1": "Internal" },
    groups: [
      { id: "g1", kind: GroupKind.family },
      { id: "g2", kind: GroupKind.family },
    ],
    devices: [device("02:00:00:00:00:01", "g1"), device("02:00:00:00:00:02", "g2")],
    networks: [{ id: "net-1", name: "Main", zoneId: "zone-1" }],
  };
  const rule = (patch: Partial<PlanRule> = {}): PlanRule => ({
    id: "r1",
    name: "Video",
    useGeneratedName: false,
    kind: RuleKind.category,
    scope: RuleScope.group,
    groupIds: ["g1", "g2"],
    networkIds: [],
    targetIds: [4],
    domains: [],
    enabled: true,
    paused: false,
    system: false,
    liftedGroupIds: [],
    mode: RuleMode.always,
    windows: [],
    ...patch,
  });
  const reason = (ruleId: string) => ({ code: "sync" as const, serviceText: `FamilyFi rule ${ruleId}`, changeId: "c1" });
  const make = (client = new MockUnifiClient(createMockUnifiState({ sites: [{ id: SITE, internalReference: "default", name: "Test" }] }))) =>
    ({ client, plugin: new UnifiFilterPlugin({ client, siteId: SITE, timezone: "UTC", ownership: memoryOwnership(), hosts: [], topology }) });

  it("plans one firewall policy per group with the group in its key, and a write for one group leaves the other's alone", async () => {
    const { client, plugin } = make();
    const plan = plugin.plan(ruleEntries([rule()], reason));
    expect(plan.policies.map((policy) => [policy.kind, policy.key, policy.entryKeys])).toEqual([
      [FIREWALL_KIND, plannedRuleKey("r1", "always", "zone-1", "g1"), ["rule:r1|g1"]],
      [FIREWALL_KIND, plannedRuleKey("r1", "always", "zone-1", "g2"), ["rule:r1|g2"]],
    ]);
    const [one, two] = await Promise.all(plan.policies.map((policy) => plugin.create(policy)));
    const before = await client.getPolicy(SITE, two!.id);
    const lifted = plugin.plan(ruleEntries([rule({ liftedGroupIds: ["g1"] })], reason));
    expect(lifted.policies.map((policy) => policy.body.enabled)).toEqual([false, true]);
    await plugin.update(one!.id, lifted.policies[0]!);
    expect((await client.getPolicy(SITE, one!.id)).enabled).toBe(false);
    expect(await client.getPolicy(SITE, two!.id)).toEqual(before);
    expect((await plugin.list()).map((object) => object.kind)).toEqual([FIREWALL_KIND, FIREWALL_KIND]);
    await plugin.remove(one!.id, reason("r1"));
    expect((await plugin.list()).map((object) => object.id)).toEqual([two!.id]);
  });

  it("plans a whole-network rule as one object for its networks, an off rule switched off, and needs the topology", () => {
    const { plugin } = make();
    const [network] = plugin.plan(ruleEntries([rule({ scope: RuleScope.network, groupIds: [], networkIds: ["net-1"] })], reason)).policies;
    expect(network).toMatchObject({ key: plannedRuleKey("r1", "always", "zone-1", NETWORK_GROUP_KEY), record: { groupKey: NETWORK_GROUP_KEY, objectKind: "firewall" } });
    const entries = ruleEntries([rule({ enabled: false })], reason);
    expect(entries.map((item) => item.state)).toEqual(["off", "off"]);
    expect(plugin.plan(entries).policies.every((policy) => policy.body.enabled === false)).toBe(true);
    const bare = new UnifiFilterPlugin({ client: make().client, siteId: SITE, timezone: "UTC", ownership: memoryOwnership(), hosts: [] });
    expect(() => bare.plan(entries)).toThrow(/topology/);
    expect(bare.plan([])).toMatchObject({ policies: [], refused: [] });
  });
});

describe("UniFi plugin: observe, against the mock gateway's DNS settings", () => {
  const HOME = "22222222-2222-4222-8222-2222222222f0";
  const setup = () => {
    let gateway: MockUnifiClient | undefined;
    let api: UnifiClient | undefined;
    const fixture = createMockPluginFixture(undefined, {
      plugin: (deps) => {
        gateway = deps.gateway;
        api = deps.api;
        return new UnifiFilterPlugin({ client: deps.api, siteId: deps.siteId, timezone: deps.timezone, ownership: memoryOwnership(), hosts: ["127.0.0.1"] });
      },
    });
    const home = gateway!.state.networks.find((network) => network.id === HOME)!;
    const dhcp = (dhcpConfiguration: { mode: string; dnsServerIpAddressesOverride?: string[] | null } | null) => (home.ipv4Configuration!.dhcpConfiguration = dhcpConfiguration);
    // A fresh plugin over the same gateway: the plugin reads the gateway once, as one sync pass does.
    const observe = (group: GroupRef) => new UnifiFilterPlugin({ client: gateway!, siteId: SITE_ID, timezone: fixture.timezone, ownership: memoryOwnership(), hosts: [] }).observe(group);
    apis.set(fixture, api!);
    return { fixture, gateway: gateway!, dhcp, observe };
  };
  const SITE_ID = "11111111-1111-4111-8111-111111111111";
  /** The fixture's faulty client, which `fail` acts on. */
  const apis = new WeakMap<object, UnifiClient>();
  const fixtureApi = (fixture: object) => apis.get(fixture)!;

  it("is observed when the network hands out the gateway, or a server lookups reach across it", async () => {
    const { fixture, dhcp, observe } = setup();
    expect(await observe(fixture.groups.kids)).toBe("observed");
    dhcp({ mode: "SERVER", dnsServerIpAddressesOverride: ["192.0.2.1"] });
    expect(await observe(fixture.groups.kids)).toBe("observed");
    dhcp({ mode: "SERVER", dnsServerIpAddressesOverride: ["198.51.100.53", "203.0.113.53"] });
    expect(await observe(fixture.groups.kids)).toBe("observed");
    expect(await observe(fixture.groups.network)).toBe("observed");
  });

  it("is not observed when the network hands out a DNS server on itself, or the gateway doesn't see a device", async () => {
    const { fixture, dhcp, observe } = setup();
    dhcp({ mode: "SERVER", dnsServerIpAddressesOverride: ["203.0.113.53", "192.0.2.53"] });
    expect(await observe(fixture.groups.kids)).toBe("not_observed");
    expect(await observe(fixture.groups.teens)).toBe("not_observed");
    expect(await observe(fixture.groups.network)).toBe("observed");
    expect(await observe({ id: "g", devices: [fixture.unknownDevice], networkIds: [] })).toBe("not_observed");
  });

  it("is unknown, never observed, when the gateway can't be read or doesn't say", async () => {
    const { fixture, gateway, dhcp, observe } = setup();
    const { kids } = fixture.groups;
    fixture.fail({ kind: "unreachable", times: 100 });
    expect(await fixture.plugin.observe(kids)).toBe("unknown");
    fixture.fail(null);
    // A failed read is tried again; a good one is kept for the plugin's pass.
    expect(await fixture.plugin.observe(kids)).toBe("observed");
    const reads = gateway.calls.length;
    expect(await fixture.plugin.observe(fixture.groups.teens)).toBe("observed");
    expect(gateway.calls.length).toBe(reads);
    // The network's own details unread.
    fixture.fail({ kind: "unreachable", method: "getNetwork", times: 100 });
    const unread = new UnifiFilterPlugin({ client: fixtureApi(fixture), siteId: SITE_ID, timezone: "UTC", ownership: memoryOwnership(), hosts: [] });
    expect(await unread.observe(kids)).toBe("unknown");
    fixture.fail(null);
    // DHCP not served by the gateway, or not said.
    dhcp(null);
    expect(await observe(kids)).toBe("unknown");
    dhcp({ mode: "RELAY" });
    expect(await observe(kids)).toBe("unknown");
    dhcp({ mode: "SERVER" });
    expect(await observe(kids)).toBe("observed");
    // A device the gateway sees on no network it knows, a network it doesn't have, and a group with nothing in it.
    gateway.state.clients = gateway.state.clients.map((client) => ({ ...client, ipAddress: undefined }));
    expect(await observe(kids)).toBe("unknown");
    expect(await observe({ id: "g", devices: [], networkIds: ["missing"] })).toBe("unknown");
    expect(await observe({ id: "g", devices: [], networkIds: [] })).toBe("unknown");
  });

  it("resists other DNS servers only", () => {
    expect(setup().fixture.plugin.capabilities.resists).toEqual(["other_dns"]);
  });
});
