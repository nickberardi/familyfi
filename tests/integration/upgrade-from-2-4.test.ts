/**
 * Upgrading a household from 2.4 to 3.0 while a parent's lifts are on: a rule allowed for everyone,
 * and Lock DNS allowed for one group. 3.0 has no allow verb, so each must still be on after the
 * migration, still take more time, and still end by the new Resume.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState, FamilyRole, GroupKind, RuleLiftKind, RuleMode } from "@prisma/client";
import { prisma } from "@/server/db";
import { extendGroup, resumeGroup, unblockGroup } from "@/server/group-lifts";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { extendRule, resumeRule, switchRule } from "@/server/rule-lifts";
import { ensureLockDnsRule } from "@/server/rules";
import { setLockDnsResolverForTests } from "@/server/unifi/lock-dns";
import { INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedContentRule, seedDevice } from "../helpers/db";
import { categories } from "../helpers/filter-values";
import { runSql, toSchema24, toSchema30 } from "../helpers/schema-2-4";
import { adminSession } from "../helpers/session";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";

const MAC = "02:00:00:00:00:01";
const MINUTE = 60_000;

let client: ReturnType<typeof fixtureUnifiClient>;

/** Whether the gateway blocks the device by a policy whose name starts so. */
const blocks = (name: string) => client.state.policies.some((policy) => policy.name.startsWith(name) && policy.enabled && policyMacs(policy).includes(MAC));

describe("upgrading from 2.4 while something is allowed", () => {
  let groupId: string;
  let ruleId: string;
  let until: Date;

  beforeEach(async () => {
    await toSchema30();
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    setLockDnsResolverForTests(async () => []);
    until = new Date(Date.now() + 30 * MINUTE);

    const session = await adminSession();
    groupId = (await prisma().group.create({ data: { kind: GroupKind.family, name: "One", familyRole: FamilyRole.child } })).id;
    await seedDevice({ mac: MAC, groupId, zoneId: INTERNAL_ZONE, assignment: AssignmentState.assigned });
    ruleId = (await seedContentRule({ name: "Video", mode: RuleMode.always, filterValues: categories(4), groups: { create: { groupId } } })).id;
    await ensureLockDnsRule();
    await switchRule(session, "dns", true);
    await runReconcileOnce();
    expect([blocks("FamilyFi Video"), blocks("FamilyFi Lock DNS")]).toEqual([true, true]);

    // What 2.4's allow wrote: a kind on the rule's own lift, and one on the group's.
    await toSchema24();
    await runSql(`
      UPDATE "Rule" SET "pauseActive" = true, "pauseUntil" = '${until.toISOString()}', "pauseKind" = 'allow', "pausedByName" = 'Administrator' WHERE "id" = '${ruleId}';
      UPDATE "RuleGroup" SET "pauseActive" = true, "pauseUntil" = '${until.toISOString()}', "pauseKind" = 'allow', "pausedByName" = 'Administrator' WHERE "ruleId" = 'dns' AND "groupId" = '${groupId}'`);
    await toSchema30();
  });

  afterEach(async () => {
    setReconcileClientForTests(undefined);
    setLockDnsResolverForTests(undefined);
    await toSchema30();
  });

  it("keeps both lifts on, with their end and who set them", async () => {
    expect(await prisma().rule.findUniqueOrThrow({ where: { id: ruleId } })).toMatchObject({ enabled: true, pauseActive: true, pauseUntil: until, pausedByName: "Administrator" });
    expect(await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: "dns", groupId } } })).toMatchObject({ pauseActive: true, pauseUntil: until, pauseKind: RuleLiftKind.allow, pausedByName: "Administrator" });
    await runReconcileOnce();
    expect([blocks("FamilyFi Video"), blocks("FamilyFi Lock DNS")]).toEqual([false, false]);
  });

  it("gives each more time, then puts each back, by the rule's own verbs and the group's with its id", async () => {
    const session = await adminSession();
    const later = new Date(until.getTime() + 15 * MINUTE).toISOString();
    expect((await extendRule(ruleId, 15)).rule.pause).toMatchObject({ active: true, until: later });
    const extended = await extendGroup(session, groupId, { ruleId: "dns", minutes: 15 });
    expect(extended.rules[0]!.groupPauses).toMatchObject([{ groupId, pause: { active: true, until: later, kind: "allow" } }]);

    // The group's own unblock neither made the Lock DNS lift nor ends it.
    await resumeGroup(session, groupId, { of: "unblock" });
    expect((await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: "dns", groupId } } })).pauseActive).toBe(true);

    expect((await resumeRule(ruleId)).rule.pause.active).toBe(false);
    expect((await resumeGroup(session, groupId, { ruleId: "dns" })).rules[0]!.groupPauses).toEqual([]);
    await runReconcileOnce();
    expect([blocks("FamilyFi Video"), blocks("FamilyFi Lock DNS")]).toEqual([true, true]);
  });

  it("lifts either anew over the old one", async () => {
    const session = await adminSession();
    await unblockGroup(session, groupId, { ruleId: "dns", until: null });
    expect(await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: "dns", groupId } } })).toMatchObject({ pauseActive: true, pauseUntil: null, pauseKind: RuleLiftKind.pause });
  });
});
