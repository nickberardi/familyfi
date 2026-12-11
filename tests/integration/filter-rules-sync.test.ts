/**
 * Sync hands filter rules to the filter plugin (#571): each becomes a content filtering policy for
 * its groups' devices, kept by the ids the plugin records in PluginValue.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState, FamilyRole, GroupKind } from "@prisma/client";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { deleteRule, liftRule } from "@/server/rule-lifts";
import { createRule, RuleCreateBody } from "@/server/rules";
import { storedCoverage } from "@/server/policy-coverage";
import { ruleFilterValues } from "@/server/plugin-values";
import { FILTER_PLUGIN } from "@/server/plugins/filter/active";
import { syncStatus } from "@/server/sync-status";
import { INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { adminSession } from "../helpers/session";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const FIRST = "02:00:00:00:00:41";
const SECOND = "02:00:00:00:00:42";

let session: Awaited<ReturnType<typeof adminSession>>;
let client: ReturnType<typeof fixtureUnifiClient>;

async function child(name: string, mac: string) {
  const group = await prisma().group.create({ data: { kind: GroupKind.family, name, familyRole: FamilyRole.child } });
  await seedDevice({ mac, groupId: group.id, zoneId: INTERNAL_ZONE, assignment: AssignmentState.assigned });
  return group;
}

async function filterRule(groupIds: string[]) {
  const { rule } = await createRule(
    RuleCreateBody.parse({ name: "Safe searching", kind: "filter", groupIds, mode: "always", filterValues: { SAFE_SEARCH: true, FAMILY: true } }),
  );
  return rule;
}

const ours = () => client.state.contentFilters.filter((policy) => policy.name.startsWith("FamilyFi "));
const writes = () => client.calls.filter((call) => call.method !== "GET" && call.path.includes("content-filtering")).length;

describe("filter rules sync", () => {
  beforeEach(async () => {
    process.env.FAMILYFI_FLAGS = "filter-rules";
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    session = await adminSession();
  });

  afterEach(() => {
    delete process.env.FAMILYFI_FLAGS;
    setReconcileClientForTests(undefined);
  });

  it("a filter rule becomes a content filtering policy for its groups' devices, and no firewall policy", async () => {
    const one = await child("One", FIRST);
    const two = await child("Two", SECOND);
    const rule = await filterRule([one.id, two.id]);
    expect(await runReconcileOnce()).toBe(true);
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({
      name: "FamilyFi Safe searching",
      enabled: true,
      client_macs: [FIRST, SECOND],
      categories: ["FAMILY"],
      safe_search: ["GOOGLE", "BING", "YOUTUBE"],
    });
    expect(await prisma().rulePolicy.count({ where: { ruleId: rule.id } })).toBe(0);
    const status = await syncStatus();
    expect(status.failingCount).toBe(0);
    expect(status.lastRun?.status).toBe("applied");
  });

  it("a second sync writes nothing", async () => {
    const one = await child("One", FIRST);
    await filterRule([one.id]);
    await runReconcileOnce();
    const before = writes();
    await runReconcileOnce();
    expect(writes()).toBe(before);
  });

  it("a rule allow for one group takes that group's devices out, and its end puts them back", async () => {
    const one = await child("One", FIRST);
    const two = await child("Two", SECOND);
    const rule = await filterRule([one.id, two.id]);
    await runReconcileOnce();
    await liftRule(session, "allow", { ruleId: rule.id, groupId: one.id }, {});
    await runReconcileOnce();
    expect(ours()[0].client_macs).toEqual([SECOND]);
    await liftRule(session, "disallow", { ruleId: rule.id, groupId: one.id }, {});
    await runReconcileOnce();
    expect(ours()[0].client_macs).toEqual([FIRST, SECOND]);
  });

  it("a rule allow for the only group with devices switches the policy off, and the pass still applies", async () => {
    const one = await child("One", FIRST);
    const empty = await prisma().group.create({ data: { kind: GroupKind.family, name: "Empty", familyRole: FamilyRole.child } });
    const rule = await filterRule([one.id, empty.id]);
    await runReconcileOnce();
    expect(ours()[0]).toMatchObject({ enabled: true, client_macs: [FIRST] });
    await liftRule(session, "allow", { ruleId: rule.id, groupId: one.id }, {});
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({ enabled: false, client_macs: [FIRST] });
    expect((await syncStatus()).lastRun).toMatchObject({ status: "applied", error: null });
  });

  it("a filter rule whose only device is unassigned loses its policy", async () => {
    const one = await child("One", FIRST);
    await filterRule([one.id]);
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    await prisma().device.updateMany({ where: { groupId: one.id }, data: { groupId: null, assignment: AssignmentState.quarantined } });
    await runReconcileOnce();
    expect(ours()).toHaveLength(0);
  });

  it("a rule pause switches the policy off and keeps it", async () => {
    const one = await child("One", FIRST);
    const rule = await filterRule([one.id]);
    await runReconcileOnce();
    const id = ours()[0]._id;
    await liftRule(session, "pause", { ruleId: rule.id }, {});
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({ _id: id, enabled: false });
  });

  it("a deleted rule's policy is deleted at the next sync, and its record with it", async () => {
    const one = await child("One", FIRST);
    const rule = await filterRule([one.id]);
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    await deleteRule(rule.id);
    await runReconcileOnce();
    expect(ours()).toHaveLength(0);
    expect(await prisma().pluginValue.count()).toBe(0);
  });

  it("a write the gateway refuses makes the pass partial, and its error is the run's error", async () => {
    const one = await child("One", FIRST);
    await filterRule([one.id]);
    client.failNextContentFilterWrite = true;
    await runReconcileOnce();
    const run = await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } });
    expect(run?.status).toBe("partial");
    expect(run?.error).toBeTruthy();
    expect((await syncStatus()).failingCount).toBeGreaterThan(0);
  });

  it("a group covered only by a synced filter rule has no missing-policy issue", async () => {
    const one = await child("One", FIRST);
    await filterRule([one.id]);
    await runReconcileOnce();
    const { issues } = await storedCoverage({ now: new Date(), deviceInScope: () => true });
    expect(issues.filter((issue) => issue.groupId === one.id)).toEqual([]);
  });

  it("with the flag off, sync deletes the plugin's policies and leaves the rule and its selections", async () => {
    const one = await child("One", FIRST);
    const rule = await filterRule([one.id]);
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    delete process.env.FAMILYFI_FLAGS;
    await runReconcileOnce();
    expect(ours()).toHaveLength(0);
    expect(await prisma().rule.findUnique({ where: { id: rule.id } })).not.toBeNull();
    expect((await ruleFilterValues(FILTER_PLUGIN, [rule.id])).get(rule.id)).toEqual({ SAFE_SEARCH: true, FAMILY: true });
  });

  it("a content filtering policy an administrator made is never touched", async () => {
    client.state.contentFilters.push({
      _id: "admin-filter", name: "FamilyFi Safe searching", enabled: true, client_macs: [FIRST], network_ids: [], categories: ["FAMILY"],
      allow_list: [], block_list: [], safe_search: [], schedule: { mode: "ALWAYS" },
    });
    const one = await child("One", FIRST);
    const rule = await filterRule([one.id]);
    await runReconcileOnce();
    await deleteRule(rule.id);
    await runReconcileOnce();
    expect(client.state.contentFilters.map((policy) => policy._id)).toEqual(["admin-filter"]);
    expect(client.calls.some((call) => call.method !== "GET" && call.path.includes("admin-filter"))).toBe(false);
  });
});
