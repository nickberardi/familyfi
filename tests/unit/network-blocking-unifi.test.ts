/**
 * The UniFi network blocking provider (issue 618, issue 620 PR6): compiled connection entries to
 * firewall policy shapes, per connection kind, with today's keys; and core apply over it.
 */

import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID } from "@/lib/rules";
import { compileEntries, type CompileInput } from "@/server/entries/compile";
import { FIREWALL_KIND, memoryOwnership, UnifiFilterPlugin } from "@/server/filters/plugins/unifi/plugin";
import { serviceReason } from "@/server/filters/translate";
import { applyEntries, type ObjectRecord, type ObjectStore } from "@/server/plugins/apply";
import type { ConnectionEntry } from "@/server/plugins/interface";
import { plannedKey, plannedRuleKey, UnifiNetworkBlocking } from "@/server/plugins/unifi/network-blocking";
import type { EntryTopology } from "@/server/plugins/unifi/plan-entries";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import type { PlanRule } from "@/server/unifi/plan-rules";

const SITE = "site-1";
const NOW = new Date("2026-12-09T18:00:00Z");
const MAC = "02:00:00:00:01:01";
const reason = (ruleId: string) => serviceReason({ code: "sync", ruleId, changeId: "revision-1" });

const topology: EntryTopology = {
  destinationZoneId: "ext",
  zoneNames: { z1: "Internal" },
  devices: [{ mac: MAC, groupId: "g0", assignment: AssignmentState.assigned, zoneId: "z1", inScope: true }],
  networks: [{ id: "n1", name: "Default", zoneId: "z1" }],
};

const rule = (patch: Partial<PlanRule>): PlanRule => ({
  id: "r1",
  name: "Rule",
  useGeneratedName: false,
  kind: RuleKind.internet,
  scope: RuleScope.group,
  groupIds: ["g0"],
  networkIds: [],
  targetIds: [],
  domains: [],
  enabled: true,
  paused: false,
  system: false,
  liftedGroupIds: [],
  mode: RuleMode.always,
  windows: [],
  ...patch,
});

const input = (rules: PlanRule[], patch: Partial<CompileInput> = {}): CompileInput => ({
  rules,
  now: NOW,
  timezone: "UTC",
  groups: [{ id: "g0", kind: GroupKind.family }],
  devices: topology.devices,
  quarantineEnforced: false,
  quarantinePaused: false,
  reason,
  ...patch,
});

function provider(top: EntryTopology = topology) {
  const client = new MockUnifiClient(createMockUnifiState({ sites: [{ id: SITE, internalReference: "default", name: "Test" }] }));
  const plugin = new UnifiFilterPlugin({ client, siteId: SITE, timezone: "UTC", ownership: memoryOwnership(), hosts: [] });
  return { client, blocking: new UnifiNetworkBlocking(plugin, top) };
}

const connections = (compileInput: CompileInput) => compileEntries(compileInput).filter((entry): entry is ConnectionEntry & typeof entry => entry.kind !== "domain" && entry.kind !== "catalog");
type Body = { action: { type: string }; source: { zoneId: string; trafficFilter: { type: string; macAddressFilter?: { macAddresses: string[] } } }; destination: Record<string, unknown> };

describe("UniFi network blocking plan", () => {
  it("plans an everything entry as an internet block for the group's devices, with today's key", () => {
    const { blocking } = provider();
    const { policies, refused } = blocking.plan(connections(input([rule({})])));
    expect(refused).toEqual([]);
    expect(policies.map((policy) => policy.key)).toEqual([plannedRuleKey("r1", "always", "z1", "g0")]);
    const body = policies[0]!.body as unknown as Body;
    expect(policies[0]!.kind).toBe(FIREWALL_KIND);
    expect(body.action.type).toBe("BLOCK");
    expect(body.source).toMatchObject({ zoneId: "z1", trafficFilter: { type: "MAC_ADDRESS", macAddressFilter: { macAddresses: [MAC] } } });
    expect(body.destination).toMatchObject({ zoneId: "ext" });
  });

  it("plans a country entry as a region block on the network", () => {
    const { blocking } = provider();
    const countries = rule({ id: COUNTRIES_RULE_ID, kind: RuleKind.domain, countries: ["KP"], scope: RuleScope.network, groupIds: [], networkIds: ["n1"] });
    const [policy] = blocking.plan(connections(input([countries]))).policies;
    expect(policy!.key).toBe(plannedRuleKey(COUNTRIES_RULE_ID, "always", "z1", "network"));
    expect(JSON.stringify(policy!.body)).toContain("KP");
  });

  it("plans Lock DNS's port and address entries as one policy each, leaving the household's DNS open", () => {
    const { blocking } = provider();
    const lockDns = rule({ id: LOCK_DNS_RULE_ID, kind: RuleKind.domain });
    const entries = connections(input([lockDns], { lockDnsExemptions: { addresses: ["192.0.2.53"], hosts: [] } }));
    expect(new Set(entries.map((entry) => entry.kind))).toEqual(new Set(["port", "address"]));
    const policies = blocking.plan(entries).policies;
    expect(policies.map((policy) => policy.key).sort()).toEqual(
      [...new Set(entries.map((entry) => plannedRuleKey(LOCK_DNS_RULE_ID, (entry as { slot: { windowKey: string } }).slot.windowKey, "z1", "g0")))].sort(),
    );
    expect(JSON.stringify(policies)).toContain("192.0.2.53");
  });

  it("plans quarantine as one internet block per zone, with today's key", () => {
    const quarantined = [{ ...topology.devices[0]!, groupId: null, assignment: AssignmentState.quarantined }];
    const entries = connections(input([], { devices: quarantined, quarantineEnforced: true }));
    const [policy] = provider({ ...topology, devices: quarantined }).blocking.plan(entries).policies;
    expect(policy!.key).toBe(plannedKey("quarantine", null, "z1"));
    expect((policy!.body as unknown as Body).source.trafficFilter.macAddressFilter!.macAddresses).toEqual([MAC]);
  });

  it("refuses an entry the compiler did not place", () => {
    const { blocking } = provider();
    const loose: ConnectionEntry = { key: "loose", ruleId: "r1", name: "Loose", target: { kind: "household" }, state: "on", schedule: { kind: "always" }, reason: reason("r1"), kind: "everything", effect: "block" };
    expect(blocking.plan([loose])).toEqual({ policies: [], refused: [{ entryKey: "loose", code: "unsupported", text: expect.any(String) }] });
  });
});

describe("core apply over the UniFi network blocking provider", () => {
  it("creates once, writes nothing on the next pass, and removes what is no longer planned", async () => {
    const { client, blocking } = provider();
    const records = new Map<string, ObjectRecord>();
    const store: ObjectStore = {
      all: async () => [...records.values()],
      put: async (record) => void records.set(record.key, record),
      drop: async (key) => void records.delete(key),
    };
    const entries = connections(input([rule({})]));
    expect(await applyEntries(blocking, entries, store, reason("sync"))).toMatchObject({ created: 1, updated: 0, removed: 0 });
    const writes = client.calls.length;
    expect(await applyEntries(blocking, entries, store, reason("sync"))).toMatchObject({ created: 0, updated: 0, removed: 0 });
    expect(client.calls.slice(writes).filter((call) => call.method !== "GET")).toEqual([]);
    expect(await applyEntries(blocking, [], store, reason("sync"))).toMatchObject({ removed: 1 });
    expect(await blocking.list()).toEqual([]);
  });
});
