/**
 * A category, app or website rule gives the gateway the same firewall policies, under the same
 * keys, whether the core plans it directly or it goes through the UniFi plugin as a Filter rule.
 * This is what lets a household's rules move into the plugin without one gateway write.
 */

import { describe, expect, it } from "vitest";
import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "@/lib/filter-items";
import { memoryPluginStore } from "@/server/plugin-values";
import type { FilterValue } from "@/server/plugins/filter/plugin";
import { pluginRules } from "@/server/plugins/filter/plugin-rules";
import { UnifiFilterPlugin } from "@/server/plugins/filter/unifi";
import type { UnifiPolicyObject } from "@/server/plugins/filter/unifi-firewall";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import { planRulePolicies, rulePolicyWrite, type PlanRule, type PlanRuleDevice } from "@/server/unifi/plan-rules";
import type { FirewallPolicyWrite } from "@/server/unifi/types";

type Input = Parameters<typeof planRulePolicies>[0];

const INTERNAL = "zone-internal";
const IOT = "zone-iot";
const device = (n: number, groupId: string, zoneId: string | null = INTERNAL, inScope = true): PlanRuleDevice => ({
  mac: `02:00:00:00:00:0${n}`,
  assignment: "assigned",
  groupId,
  zoneId,
  inScope,
});

function planRule(over: Partial<PlanRule>): PlanRule {
  return {
    id: "rule-1", name: "Homework", useGeneratedName: false, kind: "category", scope: "group", groupIds: ["g1"], networkIds: [],
    targetIds: [4], domains: [], enabled: true, paused: false, system: false, liftedGroupIds: [], liftedMacs: [], blockedMacs: [], mode: "always", windows: [],
    ...over,
  };
}

function input(rules: PlanRule[], over: Partial<Input> = {}): Input {
  return {
    destinationZoneId: "zone-external",
    zoneNames: { [INTERNAL]: "Internal", [IOT]: "IoT" },
    groups: [{ id: "g1", kind: "family" }, { id: "g2", kind: "family" }],
    devices: [device(1, "g1"), device(2, "g1"), device(3, "g2")],
    networks: [{ id: "net-1", name: "Home", zoneId: INTERNAL }, { id: "net-2", name: "Lab", zoneId: null }],
    networkScope: { manageAllNetworks: false, managedNetworkIds: ["net-1", "net-2"] },
    categoryWebsites: {},
    rules,
    ...over,
  };
}

async function bothWays(given: Input) {
  const planned = planRulePolicies(given);
  const direct = Object.fromEntries(planned.policies.map((policy) => [policy.key, rulePolicyWrite(policy)]));

  const client = new MockUnifiClient(createMockUnifiState({}));
  const store = memoryPluginStore();
  const plugin = new UnifiFilterPlugin({
    client,
    siteId: "site-1",
    store,
    site: {
      destinationZoneId: given.destinationZoneId,
      zoneNames: given.zoneNames ?? {},
      devices: given.devices
        .filter((each) => each.groupId && each.mac !== given.familyfiMac)
        .map((each) => ({ mac: each.mac, groupId: each.groupId!, zoneId: each.zoneId, inScope: each.inScope !== false })),
      networks: given.networks ?? [],
      networkScope: given.networkScope!,
      categoryWebsites: given.categoryWebsites ?? {},
      familyfiMac: given.familyfiMac ?? null,
    },
  });
  await plugin.sync(
    pluginRules({
      plugin: "unifi",
      rules: given.rules.map((rule) => {
        const values: Record<string, FilterValue> = {};
        for (const id of rule.targetIds) values[rule.kind === "category" ? dpiCategoryItem(id) : dpiAppItem(id)] = true;
        if (rule.domains.length > 0) values[BLOCKED_WEBSITES] = rule.domains;
        return { ...rule, scope: rule.scope, rows: {}, values };
      }),
      devices: given.devices,
      familyfiMac: given.familyfiMac,
    }),
  );
  // Nothing is deleted here, so the gateway's policies are in the order they were created.
  const creates = client.calls.filter((call) => call.method === "POST").map((call) => call.body as FirewallPolicyWrite);
  const throughPlugin: Record<string, FirewallPolicyWrite> = {};
  for (const row of await store.list<UnifiPolicyObject>("policy:")) {
    throughPlugin[row.key.slice("policy:".length)] = creates[client.state.policies.findIndex((policy) => policy.id === row.value.externalId)];
  }
  return { direct, throughPlugin, retain: planned.retainRuleIds };
}

async function same(given: Input, count: number) {
  const { direct, throughPlugin } = await bothWays(given);
  expect(Object.keys(direct)).toHaveLength(count);
  expect(throughPlugin).toEqual(direct);
}

const window = (id: string, name: string, days = [1, 2, 3], position = 0) => ({ id, position, name, days, start: "20:00", end: "07:00" });

describe("a rule through the UniFi plugin makes the policies the core made", () => {
  it("an always-on category rule, and one with websites beside it", async () => {
    await same(input([planRule({})]), 1);
    await same(input([planRule({ targetIds: [4, 24] })], { categoryWebsites: { video: ["b.example", "a.example"] } }), 2);
  });

  it("a scheduled rule with a named and an unnamed window, and a rule with one window", async () => {
    await same(input([planRule({ mode: "scheduled", windows: [window("w2", "", [6], 1), window("w1", "Evening")] })]), 2);
    await same(input([planRule({ mode: "scheduled", windows: [window("w1", "Evening")] })]), 1);
  });

  it("a generated name, a blank name and a name past the length limit", async () => {
    await same(input([planRule({ useGeneratedName: true }), planRule({ id: "rule-2", name: "  " }), planRule({ id: "rule-3", name: "N".repeat(140) })], { categoryWebsites: { video: ["a.example"] } }), 6);
  });

  it("an app rule and a website rule", async () => {
    await same(input([planRule({ kind: "app", targetIds: [300, 12] }), planRule({ id: "rule-2", kind: "domain", targetIds: [], domains: ["b.example", "a.example"] })]), 2);
  });

  it("devices in two zones, and a zone other than Internal", async () => {
    await same(input([planRule({})], { devices: [device(1, "g1"), device(2, "g1", IOT)] }), 2);
  });

  it("a group lifted alone, a zone whose devices are all lifted, and every group lifted", async () => {
    await same(input([planRule({ groupIds: ["g1", "g2"], liftedGroupIds: ["g2"] })]), 1);
    await same(input([planRule({ groupIds: ["g1", "g2"], liftedGroupIds: ["g2"] })], { devices: [device(1, "g1"), device(3, "g2", IOT)] }), 2);
    await same(input([planRule({ groupIds: ["g1", "g2"], liftedGroupIds: ["g1", "g2"] })]), 1);
  });

  it("one device lifted alone, one beside a lifted group, a zone left with none, and every device lifted", async () => {
    const [first, second] = [device(1, "g1").mac, device(2, "g1").mac];
    await same(input([planRule({ liftedMacs: [first] })]), 1);
    await same(input([planRule({ groupIds: ["g1", "g2"], liftedGroupIds: ["g2"], liftedMacs: [first] })]), 1);
    await same(input([planRule({ liftedMacs: [first] })], { devices: [device(1, "g1", IOT), device(2, "g1")] }), 2);
    await same(input([planRule({ liftedMacs: [first, second] })]), 1);
  });

  it("a paused rule and a rule switched off", async () => {
    await same(input([planRule({ paused: true }), planRule({ id: "rule-2", enabled: false })]), 2);
  });

  it("a device with no zone and a device off the managed networks keep the rule’s policies", async () => {
    const given = input([planRule({})], { devices: [device(1, "g1"), device(2, "g1", null), device(3, "g1", INTERNAL, false)] });
    await same(given, 1);
    expect((await bothWays(given)).retain.has("rule-1")).toBe(true);
  });

  it("the FamilyFi computer is in no policy", async () => {
    await same(input([planRule({})], { familyfiMac: "02:00:00:00:00:02" }), 1);
  });

  it("a rule on a managed network, on a network with no zone, and on unmanaged networks only", async () => {
    await same(input([planRule({ scope: "network", groupIds: [], networkIds: ["net-1", "net-2"] })]), 1);
    await same(input([planRule({ scope: "network", groupIds: [], networkIds: ["net-9"] })]), 0);
  });

  it("target ids, domains and days out of order", async () => {
    await same(input([planRule({ targetIds: [24, 4, 8], mode: "scheduled", windows: [window("w1", "", [5, 1, 3])] }), planRule({ id: "rule-2", kind: "domain", targetIds: [], domains: ["z.example", "a.example"] })]), 2);
  });
});
