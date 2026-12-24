import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { planRulePolicies, plannedRuleKey, rulePolicyWrite, type PlanRule } from "@/server/unifi/plan-rules";
import type { CategoryWebsites } from "@/lib/rules";

const device = (mac: string, groupId: string, zoneId = "zone-1") => ({
  mac,
  assignment: AssignmentState.assigned,
  groupId,
  zoneId,
  inScope: true,
});

const group = (id: string) => ({ id, kind: GroupKind.family });

const rule = (patch: Partial<PlanRule>): PlanRule => ({
  id: "r1",
  name: "Rule",
  useGeneratedName: false,
  kind: RuleKind.category,
  scope: RuleScope.group,
  groupIds: ["g1"],
  networkIds: [],
  targetIds: [4],
  domains: [],
  enabled: true,
  paused: false,
  system: false,
  liftedGroupIds: [],
  liftedMacs: [],
  blockedMacs: [],
  mode: RuleMode.always,
  windows: [],
  ...patch,
});

const plan = (rules: PlanRule[], groups = [group("g1")], devices = [device("02:00:00:00:00:01", "g1")]) =>
  planRulePolicies({
    destinationZoneId: "ext",
    zoneNames: { "zone-1": "Internal", "zone-2": "IoT" },
    groups,
    devices,
    rules,
  });

const tvDowntime = rule({
  id: "tv",
  name: "TV downtime",
  kind: RuleKind.internet,
  mode: RuleMode.scheduled,
  targetIds: [],
  windows: [
    { id: "w-dinner", position: 0, name: "Dinner", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00" },
    { id: "w-night", position: 1, name: "Overnight", days: [0, 1, 2, 3, 4, 5, 6], start: "23:00", end: "07:00" },
  ],
});

describe("planRulePolicies", () => {
  it("keeps a paused rule's policies and MACs, disabled", () => {
    const { policies } = plan([{ ...tvDowntime, paused: true }]);
    expect(policies).toHaveLength(2);
    expect(policies.every((policy) => !policy.enabled && policy.macAddresses.join() === "02:00:00:00:00:01")).toBe(true);
    expect(plan([tvDowntime]).policies.every((policy) => policy.enabled)).toBe(true);
  });

  it("takes a lifted group's devices out of a rule for that group alone, on any kind", () => {
    const video = rule({ id: "video", groupIds: ["g1", "g2"], liftedGroupIds: ["g1"] });
    const { policies } = plan(
      [video],
      [group("g1"), group("g2")],
      [device("02:00:00:00:00:01", "g1"), device("02:00:00:00:00:02", "g2")],
    );
    expect(policies.map((policy) => [policy.enabled, policy.macAddresses])).toEqual([[true, ["02:00:00:00:00:02"]]]);
  });

  it("keeps a policy disabled with its devices when every group in it is lifted", () => {
    const { policies } = plan([rule({ liftedGroupIds: ["g1"] })]);
    expect(policies.map((policy) => [policy.enabled, policy.macAddresses])).toEqual([[false, ["02:00:00:00:00:01"]]]);
  });

  it("plans a group's built-in pause rule only while it is enabled, as an unscheduled block", () => {
    const block = rule({ id: "block", name: "Betsy's Internet Pause", kind: RuleKind.internet, targetIds: [], system: true, enabled: true });
    const [policy, ...rest] = plan([block]).policies;
    expect(rest).toEqual([]);
    expect(policy).toMatchObject({ enabled: true, name: "FamilyFi Betsy's Internet Pause", macAddresses: ["02:00:00:00:00:01"] });
    expect(policy?.schedule).toBeUndefined();
    // Off, it has no policy at all, unlike an ordinary rule that is switched off.
    expect(plan([{ ...block, enabled: false }]).policies).toEqual([]);
    expect(plan([{ ...block, system: false, enabled: false }]).policies).toHaveLength(1);
    // On a break (a yes to a child's ask for a length), its policy stays, disabled, and blocks again after.
    expect(plan([{ ...block, paused: true }]).policies).toEqual([{ ...policy, enabled: false }]);
  });

  it("disables a paused rule even when its group is also lifted", () => {
    const { policies } = plan([{ ...tvDowntime, paused: true, liftedGroupIds: ["g1"] }]);
    expect(policies.every((policy) => !policy.enabled)).toBe(true);
  });

  it("plans one policy per window, named after the rule and window", () => {
    const { policies } = plan([tvDowntime]);
    expect(policies.map((policy) => [policy.key, policy.name, policy.schedule?.timeFilter])).toEqual([
      [plannedRuleKey("tv", "w-dinner", "zone-1"), "FamilyFi TV downtime – Dinner", { startTime: "18:00", stopTime: "20:00" }],
      [plannedRuleKey("tv", "w-night", "zone-1"), "FamilyFi TV downtime – Overnight", { startTime: "23:00", stopTime: "07:00" }],
    ]);
  });

  it("names the only window's policy after the rule, and an always rule's one policy", () => {
    const single = { ...tvDowntime, windows: tvDowntime.windows.slice(0, 1) };
    expect(plan([single]).policies.map((policy) => policy.name)).toEqual(["FamilyFi TV downtime"]);
    const always = rule({ name: "No social", mode: RuleMode.always });
    const { policies } = plan([always]);
    expect(policies.map((policy) => [policy.windowKey, policy.name, policy.schedule])).toEqual([["always", "FamilyFi No social", undefined]]);
  });

  it("puts every covered group's devices in the same policy, per zone", () => {
    const { policies } = plan(
      [rule({ groupIds: ["g1", "g2"] })],
      [group("g1"), group("g2"), group("g3")],
      [
        device("02:00:00:00:00:01", "g1"),
        device("02:00:00:00:00:02", "g2"),
        device("02:00:00:00:00:03", "g2", "zone-2"),
        device("02:00:00:00:00:04", "g3"),
      ],
    );
    expect(policies.map((policy) => [policy.zoneId, policy.macAddresses, policy.name])).toEqual([
      ["zone-1", ["02:00:00:00:00:01", "02:00:00:00:00:02"], "FamilyFi Rule"],
      ["zone-2", ["02:00:00:00:00:03"], "FamilyFi Rule (IoT)"],
    ]);
  });

  it("leaves a group out of the rule it is lifted for, and only that rule", () => {
    const groups = [group("g1"), group("g2")];
    const devices = [device("02:00:00:00:00:01", "g1"), device("02:00:00:00:00:02", "g2")];
    const internet = { ...tvDowntime, groupIds: ["g1", "g2"], liftedGroupIds: ["g1"] };
    const video = rule({ id: "video", groupIds: ["g1", "g2"] });
    const { policies } = plan([internet, video], groups, devices);
    const macs = (id: string) => policies.filter((policy) => policy.ruleId === id).map((policy) => [policy.macAddresses, policy.enabled]);
    expect(macs("tv")).toEqual([
      [["02:00:00:00:00:02"], true],
      [["02:00:00:00:00:02"], true],
    ]);
    expect(macs("video")).toEqual([[["02:00:00:00:00:01", "02:00:00:00:00:02"], true]]);
  });

  it("keeps a policy with no one left disabled rather than dropping it", () => {
    const { policies } = plan([{ ...tvDowntime, liftedGroupIds: ["g1"] }]);
    expect(policies.map((policy) => [policy.macAddresses, policy.enabled])).toEqual([
      [["02:00:00:00:00:01"], false],
      [["02:00:00:00:00:01"], false],
    ]);
  });

  it("plans an always-on internet rule as one unscheduled policy a lift takes a group out of, and never one on networks", () => {
    const always = { ...tvDowntime, mode: RuleMode.always, windows: [] };
    expect(plan([always]).policies.map((policy) => [policy.windowKey, policy.name, policy.schedule, policy.enabled])).toEqual([
      ["always", "FamilyFi TV downtime", undefined, true],
    ]);
    expect(plan([{ ...always, liftedGroupIds: ["g1"] }]).policies.map((policy) => policy.enabled)).toEqual([false]);
    const network = { ...always, id: "net", scope: RuleScope.network, networkIds: ["net-a"] };
    expect(plan([network]).policies).toEqual([]);
  });

  it("disables every policy of a rule turned off", () => {
    const { policies } = plan([{ ...tvDowntime, enabled: false }]);
    expect(policies.map((policy) => policy.enabled)).toEqual([false, false]);
  });

  it("retains a rule's policies while one of its devices has no zone", () => {
    const { policies, retainRuleIds } = plan([rule({})], [group("g1")], [{ ...device("02:00:00:00:00:01", "g1"), zoneId: null as unknown as string }]);
    expect(policies).toEqual([]);
    expect(retainRuleIds.has("r1")).toBe(true);
  });

  it("plans NETWORK source buckets for managed network-scoped rules", () => {
    const { policies, orphanRuleIds } = planRulePolicies({
      destinationZoneId: "ext",
      zoneNames: { "zone-1": "Internal", "zone-2": "IoT" },
      groups: [],
      devices: [],
      networks: [
        { id: "net-a", name: "Family", zoneId: "zone-1" },
        { id: "net-b", name: "IoT", zoneId: "zone-2" },
      ],
      networkScope: { manageAllNetworks: false, managedNetworkIds: ["net-a"] },
      rules: [
        rule({ id: "rn1", scope: RuleScope.network, groupIds: [], networkIds: ["net-a", "net-unmanaged"], targetIds: [24] }),
        rule({ id: "rn-orphan", kind: RuleKind.app, scope: RuleScope.network, groupIds: [], networkIds: ["net-unmanaged"], targetIds: [10001] }),
      ],
    });
    expect(policies).toHaveLength(1);
    expect(policies[0]?.sourceType).toBe("NETWORK");
    expect(policies[0]?.networkIds).toEqual(["net-a"]);
    expect(policies[0]?.macAddresses).toEqual([]);
    expect(orphanRuleIds.has("rn-orphan")).toBe(true);
  });
});

describe("one device apart from its group", () => {
  const FIRST = "02:00:00:00:00:01";
  const SECOND = "02:00:00:00:00:02";
  const both = [device(FIRST, "g1"), device(SECOND, "g1")];
  const pause = (patch: Partial<PlanRule> = {}) => rule({ id: "pause", kind: RuleKind.internet, targetIds: [], system: true, ...patch });
  const planned = (item: PlanRule, devices = both) => plan([item], [group("g1")], devices);
  const coverage = (item: PlanRule, devices = both) => planned(item, devices).policies.map((policy) => [policy.enabled, policy.macAddresses]);

  it("leaves a lifted device out of a rule, and keeps the policy disabled when every device is lifted", () => {
    expect(coverage(rule({ liftedMacs: [FIRST] }))).toEqual([[true, [SECOND]]]);
    expect(coverage(rule({ liftedMacs: [FIRST, SECOND] }))).toEqual([[false, [FIRST, SECOND]]]);
    expect(coverage(rule({ liftedMacs: [FIRST], paused: true }))).toEqual([[false, [SECOND]]]);
    expect(coverage(rule({ liftedMacs: [FIRST], enabled: false }))).toEqual([[false, [SECOND]]]);
  });

  it("blocks only the devices blocked on their own while the group is not paused", () => {
    expect(coverage(pause({ enabled: false, blockedMacs: [FIRST] }))).toEqual([[true, [FIRST]]]);
    expect(coverage(pause({ enabled: false }))).toEqual([]);
    expect(coverage(pause({ enabled: false, liftedMacs: [FIRST] }))).toEqual([]);
  });

  it("blocks a paused group without its lifted devices, and always a device blocked on its own", () => {
    expect(coverage(pause({ liftedMacs: [FIRST] }))).toEqual([[true, [SECOND]]]);
    expect(coverage(pause({ liftedMacs: [FIRST, SECOND] }))).toEqual([[false, [FIRST, SECOND]]]);
    expect(coverage(pause({ blockedMacs: [FIRST] }))).toEqual([[true, [FIRST, SECOND]]]);
    expect(coverage(pause({ paused: true, blockedMacs: [FIRST] }))).toEqual([[true, [FIRST]]]);
  });

  it("plans nothing where no blocked device is while the group is not paused, nor waits for the others' zones", () => {
    const item = pause({ enabled: false, blockedMacs: [FIRST] });
    const elsewhere = planned(item, [device(FIRST, "g1"), device(SECOND, "g1", "zone-2")]);
    expect(elsewhere.policies.map((policy) => [policy.zoneId, policy.enabled, policy.macAddresses])).toEqual([["zone-1", true, [FIRST]]]);
    const unzoned = planned(item, [device(FIRST, "g1"), { ...device(SECOND, "g1"), zoneId: null as unknown as string }]);
    expect(unzoned.retainRuleIds.size).toBe(0);
  });

  it("never names the computer FamilyFi runs on, nor a device outside the rule's groups", () => {
    const blocked = pause({ enabled: false, blockedMacs: [FIRST] });
    const { policies } = planRulePolicies({ destinationZoneId: "ext", groups: [group("g1")], devices: both, rules: [blocked], familyfiMac: FIRST });
    expect(policies).toEqual([]);
    expect(coverage(blocked, [device(FIRST, "g2"), device(SECOND, "g1")])).toEqual([]);
  });
});

describe("network-scoped rules", () => {
  const plan = (rule: PlanRule) =>
    planRulePolicies({
      destinationZoneId: "ext",
      groups: [],
      devices: [],
      networks: [
        { id: "net-a", name: "Family", zoneId: "zone-1" },
        { id: "net-z", name: "Unzoned", zoneId: null },
      ],
      networkScope: { manageAllNetworks: true, managedNetworkIds: [] },
      rules: [rule],
    });

  it("blocks websites for a whole network", () => {
    const { policies } = plan(rule({ kind: RuleKind.domain, scope: RuleScope.network, groupIds: [], networkIds: ["net-a"], targetIds: [], domains: ["example.com"] }));
    const write = rulePolicyWrite(policies[0]!);
    expect(write.source.trafficFilter).toEqual({ type: "NETWORK", networkFilter: { matchOpposite: false, networkIds: ["net-a"] } });
    expect(write.destination.trafficFilter).toEqual({ type: "DOMAIN", domainFilter: { type: "DOMAINS", domains: ["example.com"] } });
  });

  it("retains a rule's policies while one of its networks has no zone", () => {
    const { policies, retainRuleIds } = plan(rule({ scope: RuleScope.network, groupIds: [], networkIds: ["net-a", "net-z"] }));
    expect(policies.map((policy) => policy.networkIds)).toEqual([["net-a"]]);
    expect(retainRuleIds.has("r1")).toBe(true);
  });
});

describe("rulePolicyWrite", () => {
  it("blocks all traffic for an internet rule and matches domains for a website rule", () => {
    const [internet] = plan([tvDowntime]).policies;
    expect(rulePolicyWrite(internet!).destination).toEqual({ zoneId: "ext" });
    const [website] = plan([rule({ kind: RuleKind.domain, targetIds: [], domains: ["tiktokcdn.com", "tiktok.com"] })]).policies;
    const write = rulePolicyWrite(website!);
    expect(write.destination).toEqual({
      zoneId: "ext",
      trafficFilter: { type: "DOMAIN", domainFilter: { type: "DOMAINS", domains: ["tiktok.com", "tiktokcdn.com"] } },
    });
    expect(write.source.trafficFilter).toEqual({ type: "MAC_ADDRESS", macAddressFilter: { macAddresses: ["02:00:00:00:00:01"] } });
  });

  it("uses the category and app DPI shapes", () => {
    const [category] = plan([rule({})]).policies;
    expect(rulePolicyWrite(category!).destination.trafficFilter).toEqual({
      type: "APPLICATION_CATEGORY",
      applicationCategoryFilter: { applicationCategoryIds: [4] },
    });
    const [app] = plan([rule({ kind: RuleKind.app, targetIds: [10001] })]).policies;
    expect(rulePolicyWrite(app!).destination.trafficFilter).toEqual({
      type: "APPLICATION",
      applicationFilter: { applicationIds: [10001] },
    });
  });

  it("blocks the websites a category's domains switched on to Block name beside it, as one rule", () => {
    const streaming = rule({
      id: "streaming",
      name: "Streaming TV",
      targetIds: [4, 24],
      mode: RuleMode.scheduled,
      windows: [{ id: "w-evening", position: 0, name: "Evening", days: [1, 2, 3, 4, 5], start: "19:00", end: "22:00" }],
    });
    const withWebsites = (rules: PlanRule[], categoryWebsites: CategoryWebsites = { video: ["peacocktv.com"] }) =>
      planRulePolicies({ destinationZoneId: "ext", zoneNames: { "zone-1": "Internal" }, groups: [group("g1")], devices: [device("02:00:00:00:00:01", "g1")], rules, categoryWebsites });
    const { policies } = withWebsites([streaming]);
    expect(policies.map((policy) => [policy.key, policy.kind, policy.name])).toEqual([
      [plannedRuleKey("streaming", "w-evening", "zone-1"), RuleKind.category, "FamilyFi Streaming TV"],
      [plannedRuleKey("streaming", "w-evening+websites", "zone-1"), RuleKind.domain, "FamilyFi Streaming TV (websites)"],
    ]);
    const [category, websites] = policies.map((policy) => rulePolicyWrite(policy));
    expect(websites!.destination.trafficFilter).toEqual({ type: "DOMAIN", domainFilter: { type: "DOMAINS", domains: ["peacocktv.com"] } });
    expect(websites!.schedule).toEqual(category!.schedule);
    expect(websites!.source).toEqual(category!.source);

    // The websites go with the rule: paused together, and only from the household's list, never built in.
    expect(withWebsites([{ ...streaming, paused: true }]).policies.map((policy) => policy.enabled)).toEqual([false, false]);
    expect(plan([streaming]).policies).toHaveLength(1);
    expect(withWebsites([streaming], { social: ["example.com"] }).policies.at(-1)!.domains).toEqual(["example.com"]);
    expect(withWebsites([rule({ targetIds: [8] })]).policies).toHaveLength(1);
    expect(withWebsites([rule({ kind: RuleKind.app, targetIds: [4] })]).policies).toHaveLength(1);
  });

  it("blocks Block countries' regions for its groups' devices, whatever its kind", () => {
    const countries = rule({ id: "countries", name: "Block countries", kind: RuleKind.domain, targetIds: [], countries: ["RU", "KP", "RU"] });
    const [policy] = plan([countries]).policies;
    const write = rulePolicyWrite(policy!);
    expect(write.destination).toEqual({ zoneId: "ext", trafficFilter: { type: "REGION", regionFilter: { regions: ["KP", "RU"] } } });
    expect(write.source.trafficFilter).toEqual({ type: "MAC_ADDRESS", macAddressFilter: { macAddresses: ["02:00:00:00:00:01"] } });
    expect(write.schedule).toBeUndefined();
  });

  it("keeps Block countries' policy disabled while paused, and leaves out a group it is allowed for", () => {
    const countries = rule({ id: "countries", name: "Block countries", kind: RuleKind.domain, targetIds: [], groupIds: ["g1", "g2"], countries: ["KP"] });
    const devices = [device("02:00:00:00:00:01", "g1"), device("02:00:00:00:00:02", "g2")];
    const [paused] = plan([{ ...countries, paused: true }], [group("g1"), group("g2")], devices).policies;
    expect([paused!.enabled, paused!.macAddresses]).toEqual([false, ["02:00:00:00:00:01", "02:00:00:00:00:02"]]);
    const [allowed] = plan([{ ...countries, liftedGroupIds: ["g2"] }], [group("g1"), group("g2")], devices).policies;
    expect([allowed!.enabled, allowed!.macAddresses]).toEqual([true, ["02:00:00:00:00:01"]]);
    expect(rulePolicyWrite(allowed!).destination.trafficFilter).toEqual({ type: "REGION", regionFilter: { regions: ["KP"] } });
  });
});
