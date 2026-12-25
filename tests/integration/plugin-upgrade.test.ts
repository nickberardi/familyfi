/**
 * The migration that moves category, app and website rules into the filter plugin (#571) writes
 * nothing to the gateway: every policy a household had keeps its id, and the sync that follows the
 * upgrade finds nothing to change. Each test builds a household as the release before stored it,
 * with the columns and rule kinds later migrations drop put back, runs the migrations' own SQL, and syncs.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState, FamilyRole, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { prisma } from "@/server/db";
import { loadHousehold } from "@/server/household";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { listRules } from "@/server/rules";
import { categoryWebsites } from "@/server/upstream/blocked-websites";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { connectionIdentity } from "@/server/unifi/connection";
import { policyFingerprint } from "@/server/unifi/fingerprint";
import { selectExternalZone } from "@/server/unifi/mapping";
import { planRulePolicies, rulePolicyWrite, type PlanRule } from "@/server/unifi/plan-rules";
import { INTERNAL_NETWORK, INTERNAL_ZONE, IOT_NETWORK, IOT_ZONE, SITE_ID, configureConnectedHousehold, policyRecords, resetDatabase, seedDevice } from "../helpers/db";
import { apps, categories, websites } from "../helpers/filter-values";
import { runSql, toSchema24, toSchema30 } from "../helpers/schema-2-4";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const MIGRATION = readFileSync(join(process.cwd(), "prisma/migrations/20261211020000_rules_into_filter_plugin/migration.sql"), "utf8");

type OldRule = {
  name: string;
  kind: "category" | "app" | "domain" | "internet";
  targetIds?: number[];
  domains?: string[];
  groupIds?: string[];
  networkIds?: string[];
  liftedGroupIds?: string[];
  useGeneratedName?: boolean;
  enabled?: boolean;
  paused?: boolean;
  windows?: { name: string; days: number[]; start: string; end: string }[];
};

let client: ReturnType<typeof fixtureUnifiClient>;

const addColumns = () =>
  runSql(`ALTER TABLE "Rule" ADD COLUMN IF NOT EXISTS "targetIds" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[], ADD COLUMN IF NOT EXISTS "domains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`);
const dropColumns = () => runSql(`ALTER TABLE "Rule" DROP COLUMN IF EXISTS "targetIds", DROP COLUMN IF EXISTS "domains"`);

/** The migration up to the line that drops the columns, in one transaction. */
const migrate = () => runSql(`BEGIN;\n${MIGRATION.slice(0, MIGRATION.indexOf("-- columns"))}\nCOMMIT;`);

async function group(name: string, kind: GroupKind, macs: [string, string | null][]) {
  const created = await prisma().group.create({
    data: kind === GroupKind.family ? { kind, name, familyRole: FamilyRole.child } : { kind, name, monogram: name.slice(0, 2).toUpperCase() },
  });
  for (const [mac, zoneId] of macs) {
    await seedDevice({ mac, groupId: created.id, zoneId, networkId: zoneId === IOT_ZONE ? IOT_NETWORK : INTERNAL_NETWORK, assignment: AssignmentState.assigned });
  }
  return created;
}

/**
 * Stores the rules as the release before did, and puts on the gateway and on record the policies
 * its sync made for them. Returns what the gateway holds.
 */
async function householdBefore(rules: OldRule[]) {
  // A first pass settles what has nothing to do with these rules, such as quarantine.
  await runReconcileOnce();
  const planRules: PlanRule[] = [];
  for (const rule of rules) {
    const scope = rule.networkIds ? RuleScope.network : RuleScope.group;
    const created = await prisma().rule.create({
      data: {
        name: rule.name,
        kind: RuleKind.internet,
        scope,
        networkIds: rule.networkIds ?? [],
        useGeneratedName: rule.useGeneratedName ?? false,
        enabled: rule.enabled ?? true,
        pauseActive: rule.paused ?? false,
        mode: rule.windows ? RuleMode.scheduled : RuleMode.always,
        groups: { create: (rule.groupIds ?? []).map((groupId) => ({ groupId, pauseActive: (rule.liftedGroupIds ?? []).includes(groupId) })) },
        windows: { create: (rule.windows ?? []).map((window, position) => ({ ...window, position })) },
      },
      include: { windows: { orderBy: { position: "asc" } } },
    });
    await prisma().$executeRaw`UPDATE "Rule" SET "kind" = ${rule.kind}::"RuleKind", "targetIds" = ${rule.targetIds ?? []}::int[], "domains" = ${rule.domains ?? []}::text[] WHERE "id" = ${created.id}`;
    planRules.push({
      id: created.id,
      name: created.name,
      useGeneratedName: created.useGeneratedName,
      kind: rule.kind,
      scope,
      groupIds: rule.groupIds ?? [],
      networkIds: rule.networkIds ?? [],
      targetIds: rule.targetIds ?? [],
      domains: rule.domains ?? [],
      enabled: created.enabled,
      paused: created.pauseActive,
      system: false,
      liftedGroupIds: rule.liftedGroupIds ?? [],
      liftedMacs: [],
      blockedMacs: [],
      mode: created.mode,
      windows: created.windows.map(({ id, position, name, days, start, end }) => ({ id, position, name, days, start, end })),
    });
  }
  const household = await loadHousehold();
  const identity = connectionIdentity(household);
  const zones = await client.listZones(SITE_ID);
  const devices = await prisma().device.findMany();
  const planned = planRulePolicies({
    destinationZoneId: selectExternalZone(zones)!.id,
    zoneNames: Object.fromEntries(zones.map((zone) => [zone.id, zone.name])),
    groups: (await prisma().group.findMany()).map(({ id, kind }) => ({ id, kind })),
    devices: devices.map((device) => ({ ...device, inScope: true })),
    networks: (await client.listNetworks(SITE_ID)).map((network) => ({ id: network.id, name: network.name, zoneId: network.id === IOT_NETWORK ? IOT_ZONE : INTERNAL_ZONE })),
    networkScope: { manageAllNetworks: true, managedNetworkIds: [] },
    categoryWebsites: await categoryWebsites(),
    rules: planRules,
  });
  for (const policy of planned.policies) {
    const write = rulePolicyWrite(policy);
    const fingerprint = policyFingerprint(write);
    const made = await client.createPolicy(SITE_ID, write);
    await prisma().rulePolicy.create({
      data: { ruleId: policy.ruleId, windowKey: policy.windowKey, connectionIdentity: identity, siteId: SITE_ID, unifiPolicyId: made.id, zoneId: policy.zoneId, desiredFingerprint: fingerprint, desiredRevision: 1, observedEnabled: write.enabled, observedFingerprint: fingerprint },
    });
    await prisma().policyOperation.create({
      data: { intent: "create", connectionIdentity: identity, siteId: SITE_ID, payloadFingerprint: fingerprint, unifiPolicyId: made.id, status: "applied" },
    });
  }
  client.calls.length = 0;
  return { planned: planned.policies, gateway: structuredClone(client.state.policies) };
}

const HOMEWORK = [{ name: "Homework", days: [1, 2, 3, 4, 5], start: "16:00", end: "18:00" }];

describe("upgrading a household's rules into the filter plugin", () => {
  beforeEach(async () => {
    // A run that died between the two could have left the columns behind.
    await dropColumns();
    await toSchema30();
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await toSchema24();
    await addColumns();
  });

  afterEach(async () => {
    setReconcileClientForTests(undefined);
    await dropColumns();
    await toSchema30();
  });

  it("keeps every policy and writes nothing to the gateway", async () => {
    const one = await group("One", GroupKind.family, [["02:00:00:00:00:51", INTERNAL_ZONE], ["02:00:00:00:00:52", INTERNAL_ZONE]]);
    const two = await group("Two", GroupKind.family, [["02:00:00:00:00:53", INTERNAL_ZONE], ["02:00:00:00:00:54", IOT_ZONE]]);
    const things = await group("Things", GroupKind.things, [["02:00:00:00:00:55", IOT_ZONE], ["02:00:00:00:00:56", INTERNAL_ZONE]]);
    // Video blocks a website beside its category, so the rule has a websites policy to move too.
    await ensureUpstreamCategories();
    const video = await prisma().upstreamCategory.findFirstOrThrow({ where: { source: "seed", slug: "video" } });
    await prisma().upstreamDomain.create({ data: { categoryId: video.id, domain: "video-extra.example", source: "user", blocked: true } });
    const before = await householdBefore([
      { name: "Video and social", kind: "category", targetIds: [24, 4], groupIds: [one.id, two.id] },
      { name: "Evenings", kind: "category", targetIds: [8], groupIds: [one.id], windows: [{ name: "Evening", days: [0, 1, 2, 3, 4], start: "20:00", end: "07:00" }, { name: "", days: [5, 6], start: "22:00", end: "08:00" }] },
      { name: "Apps", kind: "app", targetIds: [20001, 20002], groupIds: [one.id, two.id], liftedGroupIds: [two.id], useGeneratedName: true, windows: HOMEWORK },
      { name: "Sites", kind: "domain", domains: ["one.example", "two.example"], groupIds: [things.id] },
      { name: "Lifted", kind: "domain", domains: ["three.example"], groupIds: [two.id], liftedGroupIds: [two.id] },
      { name: "Network sites", kind: "domain", domains: ["four.example"], networkIds: [INTERNAL_NETWORK] },
      { name: "Network apps", kind: "app", targetIds: [20003], networkIds: [INTERNAL_NETWORK], windows: HOMEWORK },
      { name: "Paused", kind: "category", targetIds: [11], groupIds: [one.id], paused: true },
      { name: "Off", kind: "category", targetIds: [0], groupIds: [one.id], enabled: false },
      { name: "Bedtime", kind: "internet", groupIds: [one.id], windows: [{ name: "Bedtime", days: [1, 2, 3, 4, 5], start: "21:30", end: "06:45" }] },
    ]);
    const recorded = await prisma().rulePolicy.findMany();
    expect(before.planned.length).toBeGreaterThan(10);
    expect(recorded).toHaveLength(before.planned.length);
    expect(recorded.some((row) => row.windowKey.endsWith("+websites"))).toBe(true);
    const internet = await prisma().rule.findFirstOrThrow({ where: { kind: RuleKind.internet, name: "Bedtime" } });

    await migrate();
    await dropColumns();
    await toSchema30();

    // The core keeps the internet rule's records, and the plugin has every other one by the same id.
    const kept = await prisma().rulePolicy.findMany();
    expect(kept.every((row) => row.ruleId === internet.id)).toBe(true);
    const after = await policyRecords();
    const byId = <T extends { unifiPolicyId: string | null }>(rows: T[]) => [...rows].sort((a, b) => a.unifiPolicyId!.localeCompare(b.unifiPolicyId!));
    expect(byId(after).map(({ ruleId, windowKey, zoneId, unifiPolicyId, desiredFingerprint }) => ({ ruleId, windowKey, zoneId, unifiPolicyId, desiredFingerprint }))).toEqual(
      byId(recorded).map(({ ruleId, windowKey, zoneId, unifiPolicyId, desiredFingerprint }) => ({ ruleId, windowKey, zoneId, unifiPolicyId, desiredFingerprint })),
    );
    // The creation records of the moved policies went with them, and the internet rule's stayed.
    const moved = recorded.filter((row) => row.ruleId !== internet.id).map((row) => row.unifiPolicyId!);
    expect(await prisma().policyOperation.count({ where: { unifiPolicyId: { in: moved } } })).toBe(0);
    expect(await prisma().policyOperation.count({ where: { unifiPolicyId: { in: kept.map((row) => row.unifiPolicyId!) } } })).toBe(kept.length);
    expect(await prisma().rule.count({ where: { kind: RuleKind.domain, id: { notIn: ["dns", "countries", "quarantine"] } } })).toBe(0);

    expect(await runReconcileOnce()).toBe(true);
    expect(client.calls.filter((call) => call.method !== "GET")).toEqual([]);
    expect(client.calls.filter((call) => call.path.includes("content-filtering"))).toEqual([]);
    expect(client.state.policies).toEqual(before.gateway);
    expect(byId(await policyRecords()).map((row) => row.unifiPolicyId)).toEqual(byId(recorded).map((row) => row.unifiPolicyId));

    const rules = (await listRules()).filter((rule) => !rule.builtIn);
    expect(Object.fromEntries(rules.map((rule) => [rule.name, [rule.kind, rule.filterValues ?? null]]))).toEqual({
      "Video and social": ["filter", categories(4, 24)],
      Evenings: ["filter", categories(8)],
      Apps: ["filter", apps(20001, 20002)],
      Sites: ["filter", websites("one.example", "two.example")],
      Lifted: ["filter", websites("three.example")],
      "Network sites": ["filter", websites("four.example")],
      "Network apps": ["filter", apps(20003)],
      Paused: ["filter", categories(11)],
      Off: ["filter", categories(0)],
      Bedtime: ["internet", null],
    });
  });

  it("leaves the built-in rules and a group's pause where they were", async () => {
    const one = await group("One", GroupKind.family, [["02:00:00:00:00:51", INTERNAL_ZONE]]);
    await prisma().rule.create({ data: { name: "Paused", kind: RuleKind.internet, mode: RuleMode.always, systemGroupId: one.id, groups: { create: [{ groupId: one.id }] } } });
    const builtIn = await prisma().rule.findMany({ where: { id: { in: ["dns", "countries", "quarantine"] } }, select: { id: true, kind: true } });
    await migrate();
    await dropColumns();
    await toSchema30();
    expect(await prisma().rule.findMany({ where: { id: { in: ["dns", "countries", "quarantine"] } }, select: { id: true, kind: true } })).toEqual(builtIn);
    expect(await prisma().rule.count({ where: { kind: RuleKind.filter } })).toBe(0);
    expect(await prisma().pluginValue.count()).toBe(0);
  });
});
