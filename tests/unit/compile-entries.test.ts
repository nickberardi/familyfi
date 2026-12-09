/**
 * The core entry compiler (issue 618, PR2). The equivalence part is the merge gate for PR6 (issue
 * 620, U2): planned from compiled entries, every rule kind and built-in gives exactly the keys and
 * payloads today's planners give, so moving UniFi behind the interface recreates no gateway object.
 */

import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, PROTECTIONS_RULE_ID, QUARANTINE_RULE_ID, type CategoryWebsites } from "@/lib/rules";
import { compileEntries, toEntry, type CompileInput, type CompiledEntry } from "@/server/entries/compile";
import { ruleStateInput } from "@/server/entries/state";
import { resolveTarget } from "@/server/entries/targets";
import { contentEntriesFromEntries, planFirewallFromEntries, planQuarantineFromEntries, shadowDifference, type EntryTopology } from "@/server/plugins/unifi/plan-entries";
import { subtractItemLifts, type ItemLift } from "@/server/filters/item-lifts";
import { ruleContentEntries } from "@/server/filters/plugins/unifi/plugin";
import { serviceReason } from "@/server/filters/translate";
import type { LockDnsExemptions } from "@/server/entries/dns-exemptions";
import { planPolicies } from "@/server/unifi/plan";
import { planRulePolicies, rulePolicyWrite, type PlannedRulePolicy, type PlanRule, type PlanRuleDevice, type PlanRuleNetwork } from "@/server/unifi/plan-rules";
import type { NetworkScope } from "@/server/unifi/scope";

const NOW = new Date("2026-12-09T18:00:00Z");
const TZ = "America/New_York";
const MACS = [1, 2, 3, 4, 5, 6].map((n) => `02:00:00:00:01:0${n}`);
const GROUPS = ["g0", "g1", "g2"];
const ZONE_NAMES = { z1: "Internal", z2: "IoT" };
const NETWORKS: PlanRuleNetwork[] = [
  { id: "n1", name: "Default", zoneId: "z1" },
  { id: "n2", name: "IoT", zoneId: "z2" },
  { id: "n3", name: "Guest", zoneId: null },
];
const WEBSITES: CategoryWebsites = { video: ["video.example", "clips.example"], gaming: ["games.example"], social: [] };
const reason = (ruleId: string) => serviceReason({ code: "sync", ruleId, changeId: "revision-1" });

type World = {
  rules: PlanRule[];
  devices: PlanRuleDevice[];
  itemLifts: ItemLift[];
  networkScope: NetworkScope;
  lockDnsExemptions?: LockDnsExemptions;
  familyfiMac: string | null;
  quarantineEnforced: boolean;
  categoryWebsites: CategoryWebsites;
};

const rule = (patch: Partial<PlanRule>): PlanRule => ({
  id: "r1",
  name: "Rule",
  useGeneratedName: false,
  kind: RuleKind.category,
  scope: RuleScope.group,
  groupIds: ["g0"],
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

function input(world: World): CompileInput {
  return {
    rules: world.rules,
    itemLifts: world.itemLifts,
    now: NOW,
    timezone: TZ,
    groups: GROUPS.map((id) => ({ id, kind: GroupKind.family })),
    devices: world.devices,
    lockDnsExemptions: world.lockDnsExemptions,
    familyfiMac: world.familyfiMac,
    categoryWebsites: world.categoryWebsites,
    quarantineEnforced: world.quarantineEnforced,
    quarantinePaused: false,
    reason,
  };
}

function topology(world: World): EntryTopology & { groups: { id: string; kind: GroupKind }[]; networks: PlanRuleNetwork[]; devices: PlanRuleDevice[] } {
  return {
    destinationZoneId: "ext",
    zoneNames: ZONE_NAMES,
    groups: GROUPS.map((id) => ({ id, kind: GroupKind.family })),
    devices: world.devices,
    networks: NETWORKS,
    networkScope: world.networkScope,
    familyfiMac: world.familyfiMac,
  };
}

/** The write, or why there is none: a policy naming nothing is refused the same way both ways. */
function writeOf(policy: PlannedRulePolicy): unknown {
  try {
    return rulePolicyWrite(policy);
  } catch (error) {
    return { refused: (error as Error).message };
  }
}

/** What the gateway sees of a firewall policy: its key, its record and its whole write. */
const firewallView = (policies: readonly PlannedRulePolicy[]) =>
  [...policies]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((policy) => ({
      key: policy.key,
      record: [policy.ruleId, policy.windowKey, policy.zoneId, policy.groupKey],
      lockDns: policy.lockDns ?? null,
      write: writeOf(policy),
    }));

const byKey = <T extends { key: string }>(items: readonly T[]) => [...items].sort((a, b) => a.key.localeCompare(b.key));

/** Today's planners and the compiled entries, planned both ways. */
function bothWays(world: World) {
  const top = topology(world);
  const entries = compileEntries(input(world));
  const rules = subtractItemLifts(world.rules, world.itemLifts, NOW);
  const today = planRulePolicies({ ...top, rules, lockDnsExemptions: world.lockDnsExemptions, categoryWebsites: world.categoryWebsites });
  const compiled = planFirewallFromEntries(entries, top);
  const quarantineToday = planPolicies({
    installId: "household",
    destinationZoneId: top.destinationZoneId,
    zoneNames: ZONE_NAMES,
    groups: top.groups,
    devices: world.devices.map((device) => ({ ...device })),
    quarantineEnforced: world.quarantineEnforced,
    familyfiMac: world.familyfiMac,
  });
  const quarantineCompiled = planQuarantineFromEntries(entries, top);
  const contentToday = ruleContentEntries(rules, { ...top, categoryWebsites: world.categoryWebsites }, TZ, reason);
  const contentCompiled = contentEntriesFromEntries(entries, top);
  return { entries, today, compiled, quarantineToday, quarantineCompiled, contentToday, contentCompiled };
}

function expectEquivalent(world: World) {
  const both = bothWays(world);
  expect(firewallView(both.compiled.policies)).toEqual(firewallView(both.today.policies));
  // Today's keys are unique, so a set of keys is the whole plan.
  expect(new Set(both.today.policies.map((policy) => policy.key)).size).toBe(both.today.policies.length);
  expect(both.compiled.retainRuleIds).toEqual(both.today.retainRuleIds);
  expect(both.compiled.orphanRuleIds).toEqual(both.today.orphanRuleIds);
  expect(byKey(both.quarantineCompiled.policies)).toEqual(byKey(both.quarantineToday.policies));
  expect(both.quarantineCompiled.retainOwners).toEqual(both.quarantineToday.retainOwners);
  expect(byKey(both.contentCompiled)).toEqual(byKey(both.contentToday));
  // Every entry key is unique, and nothing allows a connection.
  expect(new Set(both.entries.map((entry) => entry.key)).size).toBe(both.entries.length);
  expect(both.entries.filter((entry) => entry.effect === "allow").every((entry) => entry.kind === "domain" || entry.kind === "catalog")).toBe(true);
  return both;
}

const device = (mac: string, groupId: string | null, zoneId: string | null = "z1", patch: Partial<PlanRuleDevice> = {}): PlanRuleDevice => ({
  mac,
  assignment: groupId ? AssignmentState.assigned : AssignmentState.quarantined,
  groupId,
  zoneId,
  inScope: true,
  ...patch,
});

const world = (patch: Partial<World>): World => ({
  rules: [],
  devices: [device(MACS[0]!, "g0"), device(MACS[1]!, "g1", "z2"), device(MACS[2]!, null)],
  itemLifts: [],
  networkScope: { manageAllNetworks: true, managedNetworkIds: [] },
  familyfiMac: null,
  quarantineEnforced: true,
  categoryWebsites: WEBSITES,
  ...patch,
});

const windows = [
  { id: "w-dinner", position: 1, name: "Dinner", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00" },
  { id: "w-night", position: 0, name: "", days: [1, 3, 5], start: "22:00", end: "06:30" },
];

const kinds = (entries: readonly CompiledEntry[], ruleId: string) => [...new Set(entries.filter((entry) => entry.ruleId === ruleId).map((entry) => `${entry.kind}:${entry.effect}`))].sort();

describe("compileEntries: one case per rule kind", () => {
  it("compiles an internet rule to everything, per window", () => {
    const { entries } = expectEquivalent(world({ rules: [rule({ id: "net", kind: RuleKind.internet, targetIds: [], mode: RuleMode.scheduled, windows, groupIds: ["g0", "g1"] })] }));
    expect(kinds(entries, "net")).toEqual(["everything:block"]);
    expect(entries.filter((entry) => entry.ruleId === "net")).toHaveLength(4);
    expect(entries.find((entry) => entry.ruleId === "net")!.schedule).toMatchObject({ kind: "window", timezone: TZ });
  });

  it("compiles a category rule to catalog entries, and its curated websites beside it", () => {
    const { entries, today } = expectEquivalent(world({ rules: [rule({ id: "cat", targetIds: [4, 8, 99] })] }));
    expect(kinds(entries, "cat")).toEqual(["catalog:block", "domain:block"]);
    expect(today.policies.map((policy) => policy.windowKey).sort()).toEqual(["always", "always+websites"]);
  });

  it("compiles app and website rules", () => {
    const { entries } = expectEquivalent(
      world({ rules: [rule({ id: "apps", kind: RuleKind.app, targetIds: [12, 13] }), rule({ id: "sites", kind: RuleKind.domain, targetIds: [], domains: ["a.example", "b.example"] })] }),
    );
    expect(kinds(entries, "apps")).toEqual(["catalog:block"]);
    expect(kinds(entries, "sites")).toEqual(["domain:block"]);
  });

  it("keeps a rule naming nothing as the one policy it has today", () => {
    expectEquivalent(world({ rules: [rule({ id: "empty", kind: RuleKind.domain, targetIds: [], domains: [] }), rule({ id: "none", targetIds: [] })] }));
  });

  it("compiles a filter rule to its firewall parts and its content, with allowed websites as name allows", () => {
    const filter = rule({
      id: "flt",
      kind: RuleKind.filter,
      targetIds: [],
      picks: ["slot:video", "app:12", "safe_search.search", "content.adult"],
      sitesDeny: ["deny.example"],
      sitesAllow: ["allow.example"],
      mode: RuleMode.scheduled,
      windows,
    });
    const { entries, today } = expectEquivalent(world({ rules: [filter] }));
    expect(kinds(entries, "flt")).toEqual(["catalog:block", "domain:allow", "domain:block"]);
    expect(new Set(today.policies.map((policy) => policy.windowKey.replace(/^w-\w+/, "")))).toEqual(new Set(["", "+websites", "+apps", "+sites"]));
  });

  it("subtracts an item lift for one group, keeping the other groups' objects", () => {
    const filter = rule({ id: "flt", kind: RuleKind.filter, targetIds: [], groupIds: ["g0", "g1"], picks: ["slot:video", "app:12"], sitesDeny: ["deny.example"], sitesAllow: [] });
    const itemLifts = [{ ruleId: "flt", groupId: "g1", itemKey: "app:12", until: null }];
    const { entries } = expectEquivalent(world({ rules: [filter], itemLifts }));
    expect(entries.filter((entry) => entry.ruleId === "flt" && entry.value === "unifi.app:12").map((entry) => entry.slot.groupKey)).toEqual(["g0"]);
  });

  it("switches a paused, lifted or disabled rule's entries off, keeping them", () => {
    const { entries } = expectEquivalent(
      world({
        rules: [
          rule({ id: "paused", paused: true }),
          rule({ id: "lifted", groupIds: ["g0", "g1"], liftedGroupIds: ["g1"] }),
          rule({ id: "off", enabled: false }),
        ],
      }),
    );
    expect(entries.filter((entry) => entry.ruleId === "lifted").map((entry) => `${entry.slot.groupKey}:${entry.state}`)).toContain("g1:off");
    expect(entries.filter((entry) => entry.ruleId === "paused").every((entry) => entry.state === "off")).toBe(true);
  });

  it("compiles a whole-network rule per network, planned as one object per zone", () => {
    expectEquivalent(
      world({
        rules: [rule({ id: "nets", scope: RuleScope.network, groupIds: [], networkIds: ["n1", "n2", "n3", "n1"] })],
        networkScope: { manageAllNetworks: false, managedNetworkIds: ["n1", "n3"] },
      }),
    );
    // A whole-network rule with no managed network is an orphan, both ways.
    const { compiled } = expectEquivalent(world({ rules: [rule({ id: "gone", scope: RuleScope.network, groupIds: [], networkIds: ["n2"] })], networkScope: { manageAllNetworks: false, managedNetworkIds: [] } }));
    expect(compiled.orphanRuleIds).toEqual(new Set(["gone"]));
  });
});

describe("compileEntries: built-ins", () => {
  it("compiles a group's pause block rule only while it is on", () => {
    const pause = rule({ id: "pause-g0", kind: RuleKind.internet, targetIds: [], system: true });
    expect(kinds(expectEquivalent(world({ rules: [pause] })).entries, "pause-g0")).toEqual(["everything:block"]);
    expect(expectEquivalent(world({ rules: [{ ...pause, enabled: false }] })).entries.filter((entry) => entry.ruleId === "pause-g0")).toEqual([]);
  });

  it("compiles quarantine per device, off while its switch is off or the rule is paused", () => {
    const devices = [device(MACS[0]!, null), device(MACS[1]!, "gone", "z2"), device(MACS[2]!, null, null), device(MACS[3]!, null, "z1", { inScope: false }), device(MACS[4]!, "g0")];
    const on = expectEquivalent(world({ devices }));
    expect(on.entries.filter((entry) => entry.ruleId === QUARANTINE_RULE_ID).map((entry) => entry.kind)).toEqual(["everything", "everything", "everything"]);
    expect(on.quarantineCompiled.retainOwners).toEqual(new Set(["quarantine"]));
    expectEquivalent(world({ devices, quarantineEnforced: false }));
  });

  it("compiles Lock DNS until handed over, and Block workarounds, leaving the household's DNS open", () => {
    const lockDns = rule({ id: LOCK_DNS_RULE_ID, kind: RuleKind.domain, targetIds: [], blockPrivateRelay: true, groupIds: ["g0", "g1"] });
    const protections = rule({ id: PROTECTIONS_RULE_ID, kind: RuleKind.filter, targetIds: [], picks: ["workarounds", "safe_search.search"], groupIds: ["g0"] });
    const exemptions = { addresses: ["192.0.2.53", "2001:db8::53"], hosts: ["dns.example"] };
    const both = expectEquivalent(world({ rules: [lockDns, protections], lockDnsExemptions: exemptions }));
    expect(kinds(both.entries, LOCK_DNS_RULE_ID)).toEqual(["address:block", "domain:block", "port:block"]);
    expect(both.entries.find((entry) => entry.ruleId === LOCK_DNS_RULE_ID)!.slot.leaveOpen).toEqual(["192.0.2.53", "2001:db8::53"]);
    expectEquivalent(world({ rules: [lockDns, protections] }));
  });

  it("compiles Block countries to a country entry per region", () => {
    const countries = rule({ id: COUNTRIES_RULE_ID, kind: RuleKind.domain, targetIds: [], countries: ["KP", "IR"], scope: RuleScope.network, groupIds: [], networkIds: ["n1", "n2"] });
    expect(kinds(expectEquivalent(world({ rules: [countries] })).entries, COUNTRIES_RULE_ID)).toEqual(["country:block"]);
    // A built-in with no managed network is never an orphan.
    expect(expectEquivalent(world({ rules: [countries], networkScope: { manageAllNetworks: false, managedNetworkIds: [] } })).compiled.orphanRuleIds.size).toBe(0);
  });

  it("leaves out the computer FamilyFi runs on", () => {
    const both = expectEquivalent(world({ rules: [rule({ kind: RuleKind.internet, targetIds: [] })], familyfiMac: MACS[0]! }));
    expect(both.compiled.policies).toEqual([]);
  });
});

describe("compileEntries: allows and targets", () => {
  it("throws on a connection allow", () => {
    // Only a filter rule's allowed websites allow anything, and they are name entries.
    const { entries } = bothWays(world({ rules: [rule({ id: "flt", kind: RuleKind.filter, targetIds: [], picks: [], sitesAllow: ["allow.example"] })] }));
    expect(entries.every((entry) => entry.effect === "block" || entry.kind === "domain")).toBe(true);
    const at = { key: "r", ruleId: "r", name: "Rule", target: { kind: "household" as const }, state: "on" as const, schedule: { kind: "always" as const }, reason: reason("r"), slot: { holder: "firewall" as const, windowKey: "always", groupKey: "g0" } };
    expect(() => toEntry(at, { kind: "address", value: "192.0.2.1", effect: "allow" })).toThrow(/can only block/);
    expect(toEntry(at, { kind: "domain", value: "allow.example", effect: "allow" })).toMatchObject({ kind: "domain", effect: "allow" });
  });

  it("refuses a group target a provider can't tell apart, never widening it to a network", () => {
    const group = { kind: "group" as const, group: { id: "g0", devices: [], networkIds: ["n1"] } };
    const networksOnly = resolveTarget(group, { targets: ["network", "household"], deviceIdentity: ["mac"] });
    expect(networksOnly.ok).toBe(false);
    expect(resolveTarget(group, { targets: ["group"], deviceIdentity: ["mac"] })).toEqual({ ok: true, target: group });
    const ipOnly = { kind: "device" as const, device: { id: "d", ip: "192.0.2.10" } };
    expect(resolveTarget(ipOnly, { targets: ["device"], deviceIdentity: ["mac"] }).ok).toBe(false);
    expect(resolveTarget(ipOnly, { targets: ["device"], deviceIdentity: ["ip"] }).ok).toBe(true);
  });
});

// Generated households: every rule kind and built-in, with pauses, lifts, windows, networks,
// scope and devices in and out of view, planned both ways.
const macArb = fc.constantFrom(...MACS);
const windowsArb = fc
  .uniqueArray(
    fc.record({
      id: fc.constantFrom("w1", "w2", "w3"),
      position: fc.integer({ min: 0, max: 5 }),
      name: fc.constantFrom("", "School", "Bed"),
      days: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }).map((days) => days.sort()),
      start: fc.constantFrom("07:00", "18:30", "22:00"),
      end: fc.constantFrom("08:00", "06:00", "23:59"),
    }),
    { minLength: 1, maxLength: 3, selector: (window) => window.id },
  );
const groupIdsArb = fc.uniqueArray(fc.constantFrom(...GROUPS, "gone"), { maxLength: 4 });
const ruleArb = (id: string) =>
  fc
    .record({
      kind: fc.constantFrom(RuleKind.internet, RuleKind.category, RuleKind.app, RuleKind.domain, RuleKind.filter),
      scope: fc.constantFrom(RuleScope.group, RuleScope.group, RuleScope.network),
      groupIds: groupIdsArb,
      networkIds: fc.uniqueArray(fc.constantFrom("n1", "n2", "n3"), { minLength: 1, maxLength: 3 }),
      targetIds: fc.uniqueArray(fc.constantFrom(0, 4, 7, 8, 24, 99), { maxLength: 3 }),
      domains: fc.uniqueArray(fc.constantFrom("a.example", "b.example"), { maxLength: 2 }),
      picks: fc.uniqueArray(fc.constantFrom("slot:video", "slot:gaming", "dpi:7", "app:12", "app:13", "safe_search.search", "content.adult"), { maxLength: 5 }),
      sitesDeny: fc.uniqueArray(fc.constantFrom("deny.example", "deny2.example"), { maxLength: 2 }),
      sitesAllow: fc.uniqueArray(fc.constantFrom("allow.example"), { maxLength: 1 }),
      enabled: fc.boolean(),
      paused: fc.boolean(),
      liftedGroupIds: fc.uniqueArray(fc.constantFrom(...GROUPS), { maxLength: 2 }),
      scheduled: fc.boolean(),
      windows: windowsArb,
      useGeneratedName: fc.boolean(),
      name: fc.constantFrom("Homework", "", "A rule with a very long name that goes on and on past what a gateway shows in its list of policies"),
    })
    .map(({ scheduled, ...spec }) =>
      rule({
        ...spec,
        id,
        mode: scheduled ? RuleMode.scheduled : RuleMode.always,
        windows: scheduled ? spec.windows : [],
      }),
    );
const builtInsArb = fc.record({
  pause: fc.option(fc.record({ group: fc.constantFrom(...GROUPS), enabled: fc.boolean(), paused: fc.boolean() }), { nil: undefined }),
  lockDns: fc.option(fc.record({ groupIds: groupIdsArb, enabled: fc.boolean(), relay: fc.boolean() }), { nil: undefined }),
  protections: fc.option(fc.record({ groupIds: groupIdsArb, workarounds: fc.boolean(), enabled: fc.boolean() }), { nil: undefined }),
  countries: fc.option(fc.record({ networkIds: fc.uniqueArray(fc.constantFrom("n1", "n2", "n3"), { minLength: 1, maxLength: 3 }), codes: fc.uniqueArray(fc.constantFrom("KP", "IR", "RU"), { maxLength: 3 }) }), { nil: undefined }),
});
const worldArb: fc.Arbitrary<World> = fc
  .record({
    rules: fc.array(fc.nat(), { maxLength: 6 }).chain((ids) => fc.tuple(...ids.map((_, index) => ruleArb(`r${index}`)))),
    builtIns: builtInsArb,
    devices: fc.array(
      fc.record({
        group: fc.constantFrom<string | null>(...GROUPS, "gone", null),
        zoneId: fc.constantFrom<string | null>("z1", "z2", null),
        inScope: fc.boolean(),
        quarantined: fc.boolean(),
      }),
      { minLength: MACS.length, maxLength: MACS.length },
    ),
    lifts: fc.array(fc.record({ rule: fc.nat(5), groupId: fc.constantFrom(...GROUPS), itemKey: fc.constantFrom("slot:video", "app:12", "site:deny.example", "content.adult"), expired: fc.boolean() }), { maxLength: 3 }),
    manageAll: fc.boolean(),
    managed: fc.uniqueArray(fc.constantFrom("n1", "n2", "n3")),
    exemptions: fc.option(fc.record({ addresses: fc.uniqueArray(fc.constantFrom("192.0.2.53", "198.51.100.53", "2001:db8::53"), { maxLength: 3 }), hosts: fc.uniqueArray(fc.constantFrom("dns.example"), { maxLength: 1 }) }), { nil: undefined }),
    familyfi: fc.option(macArb, { nil: null }),
    quarantineEnforced: fc.boolean(),
  })
  .map((spec) => {
    const rules: PlanRule[] = [...spec.rules];
    const { pause, lockDns, protections, countries } = spec.builtIns;
    if (pause) rules.push(rule({ id: `pause-${pause.group}`, kind: RuleKind.internet, targetIds: [], groupIds: [pause.group], system: true, enabled: pause.enabled, paused: pause.paused }));
    if (lockDns) rules.push(rule({ id: LOCK_DNS_RULE_ID, kind: RuleKind.domain, targetIds: [], groupIds: lockDns.groupIds, enabled: lockDns.enabled, blockPrivateRelay: lockDns.relay }));
    if (protections)
      rules.push(
        rule({ id: PROTECTIONS_RULE_ID, kind: RuleKind.filter, targetIds: [], groupIds: protections.groupIds, enabled: protections.enabled, picks: [...(protections.workarounds ? ["workarounds"] : []), "safe_search.search"] }),
      );
    if (countries) rules.push(rule({ id: COUNTRIES_RULE_ID, kind: RuleKind.domain, targetIds: [], scope: RuleScope.network, groupIds: [], networkIds: countries.networkIds, countries: countries.codes }));
    return {
      rules,
      devices: spec.devices.map((item, index) => ({
        mac: MACS[index]!,
        assignment: item.quarantined || !item.group ? AssignmentState.quarantined : AssignmentState.assigned,
        groupId: item.group,
        zoneId: item.zoneId,
        inScope: item.inScope,
      })),
      itemLifts: spec.lifts.map((lift) => ({ ruleId: `r${lift.rule}`, groupId: lift.groupId, itemKey: lift.itemKey, until: lift.expired ? new Date(NOW.getTime() - 60_000) : null })),
      networkScope: { manageAllNetworks: spec.manageAll, managedNetworkIds: spec.managed },
      lockDnsExemptions: spec.exemptions,
      familyfiMac: spec.familyfi,
      quarantineEnforced: spec.quarantineEnforced,
      categoryWebsites: WEBSITES,
    };
  });

describe("pause in core: each verb as an entry state (issue 618, PR4)", () => {
  const states = (entries: CompiledEntry[], ruleId: string) => [...new Set(entries.filter((entry) => entry.ruleId === ruleId).map((entry) => `${entry.slot.groupKey}:${entry.state}`))];
  const saved = (patch: Partial<Parameters<typeof ruleStateInput>[0]> = {}) => ({ enabled: true, pauseActive: false, pauseUntil: null, systemGroupId: null, groups: [], ...patch });
  const later = new Date(NOW.getTime() + 3_600_000);
  const earlier = new Date(NOW.getTime() - 3_600_000);

  it("a group pause is its block rule's one always-on everything entry, present only while paused", () => {
    const paused = rule({ id: "pause-g0", kind: RuleKind.internet, targetIds: [], ...ruleStateInput(saved({ systemGroupId: "g0" }), NOW) });
    const { entries } = expectEquivalent(world({ rules: [paused] }));
    expect(entries.filter((entry) => entry.ruleId === "pause-g0").map((entry) => [entry.kind, entry.schedule.kind, entry.state])).toEqual([["everything", "always", "on"]]);
    const unpaused = { ...paused, ...ruleStateInput(saved({ enabled: false, systemGroupId: "g0" }), NOW) };
    expect(states(expectEquivalent(world({ rules: [unpaused] })).entries, "pause-g0")).toEqual([]);
  });

  it("a break switches the pause entry off until it ends, then on again", () => {
    const onBreak = rule({ id: "pause-g0", kind: RuleKind.internet, targetIds: [], ...ruleStateInput(saved({ systemGroupId: "g0", pauseActive: true, pauseUntil: later }), NOW) });
    expect(states(expectEquivalent(world({ rules: [onBreak] })).entries, "pause-g0")).toEqual(["g0:off"]);
    const ended = { ...onBreak, ...ruleStateInput(saved({ systemGroupId: "g0", pauseActive: true, pauseUntil: earlier }), NOW) };
    expect(states(expectEquivalent(world({ rules: [ended] })).entries, "pause-g0")).toEqual(["g0:on"]);
  });

  it("a rule pause or rule allow switches every group's entries of the rule off", () => {
    const paused = rule({ id: "r", groupIds: ["g0", "g1"], ...ruleStateInput(saved({ pauseActive: true, pauseUntil: later }), NOW) });
    expect(states(expectEquivalent(world({ rules: [paused] })).entries, "r")).toEqual(["g0:off", "g1:off"]);
  });

  it("a rule lift or allowance switches only that group's entries off, until it ends", () => {
    const links = [
      { groupId: "g0", pauseActive: true, pauseUntil: later },
      { groupId: "g1", pauseActive: true, pauseUntil: earlier },
    ];
    const lifted = rule({ id: "r", groupIds: ["g0", "g1"], ...ruleStateInput(saved({ groups: links }), NOW) });
    expect(states(expectEquivalent(world({ rules: [lifted] })).entries, "r")).toEqual(["g0:off", "g1:on"]);
  });

  it("a quarantine pause switches quarantine's entries off", () => {
    const devices = [device(MACS[0]!, null)];
    const compiled = input(world({ devices }));
    expect(compileEntries({ ...compiled, quarantinePaused: true }).filter((entry) => entry.ruleId === QUARANTINE_RULE_ID).map((entry) => entry.state)).toEqual(["off"]);
    expect(compileEntries({ ...compiled, quarantinePaused: false }).filter((entry) => entry.ruleId === QUARANTINE_RULE_ID).map((entry) => entry.state)).toEqual(["on"]);
  });
});

describe("equivalence with today's planners (the PR6 merge gate)", () => {
  it("plans every generated household to the same keys and payloads", () => {
    // The households plan real objects, not only empty plans: count what they planned.
    let planned = 0;
    let content = 0;
    let quarantined = 0;
    fc.assert(
      fc.property(worldArb, (generated) => {
        const both = expectEquivalent(generated);
        planned += both.today.policies.length;
        content += both.contentToday.length;
        quarantined += both.quarantineToday.policies.length;
      }),
      { numRuns: 1500 },
    );
    expect(planned).toBeGreaterThan(1500);
    expect(content).toBeGreaterThan(300);
    expect(quarantined).toBeGreaterThan(300);
    // 1500 households take several seconds on CI, longer under coverage.
  }, 60_000);
});

describe("shadowDifference", () => {
  const generated = world({ rules: [rule({ id: "net", kind: RuleKind.internet, targetIds: [] })] });
  const keys = () => {
    const both = bothWays(generated);
    return [...both.today.policies, ...both.quarantineToday.policies].map((policy) => policy.key);
  };

  it("is null when the compiled plan has the pass's keys", () => {
    expect(shadowDifference(input(generated), topology(generated), keys())).toBeNull();
  });

  it("names the keys each side lacks", () => {
    const [first, ...rest] = keys();
    expect(shadowDifference(input(generated), topology(generated), [...rest, "rule:other:always|z1|g0"])).toEqual({ missing: ["rule:other:always|z1|g0"], extra: [first] });
  });

  it("reports a compiler that throws, without throwing", () => {
    const broken = { ...input(generated), reason: () => { throw new Error("no reason"); } };
    expect(shadowDifference(broken, topology(generated), keys())).toEqual({ error: "no reason" });
  });
});
