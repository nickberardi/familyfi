/**
 * Switching the content filtering plugin (#571 Stage 5): the household hands its policies from
 * UniFi Network to CyberSecure and back. The gateway keeps the same policies, edited in place; a
 * selection the plugin doesn't offer stays on its rule, unsent; a gateway refusal is a sync error.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState, FamilyRole, GroupKind } from "@prisma/client";
import { prisma } from "@/server/db";
import { getFilterPluginSettings, setFilterPlugin } from "@/server/filter-plugin-settings";
import { ruleFilterValues } from "@/server/plugin-values";
import { CYBERSECURE_PLUGIN } from "@/server/plugins/filter/cybersecure";
import { UNIFI_PLUGIN } from "@/server/plugins/filter/unifi";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { updateRule } from "@/server/rule-lifts";
import { planRule, previewFilterPlugin } from "@/server/rule-plan";
import { createRule, RuleCreateBody } from "@/server/rules";
import { syncStatus } from "@/server/sync-status";
import { INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { adminSession } from "../helpers/session";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const MAC = "02:00:00:00:00:51";

let session: Awaited<ReturnType<typeof adminSession>>;
let client: ReturnType<typeof fixtureUnifiClient>;
let groupId: string;

const ours = () => client.state.contentFilters.filter((policy) => policy.name.startsWith("FamilyFi "));
const contentWrites = () => client.calls.filter((call) => call.method !== "GET" && call.path.includes("content-filtering")).length;
const rows = (plugin: string) => prisma().pluginValue.count({ where: { plugin } });

async function filterRule(name: string, filterValues: Record<string, unknown>) {
  const { rule } = await createRule(RuleCreateBody.parse({ name, kind: "filter", groupIds: [groupId], mode: "always", filterValues }));
  return rule;
}

describe("switching the content filtering plugin", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    session = await adminSession();
    const group = await prisma().group.create({ data: { kind: GroupKind.family, name: "Kid", familyRole: FamilyRole.child } });
    groupId = group.id;
    await seedDevice({ mac: MAC, groupId, zoneId: INTERNAL_ZONE, assignment: AssignmentState.assigned });
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
  });

  it("a household that never switches uses UniFi Network and stores no choice", async () => {
    await filterRule("Safe", { FAMILY: true });
    await runReconcileOnce();
    expect((await getFilterPluginSettings()).plugin).toBe(UNIFI_PLUGIN);
    expect((await prisma().household.findFirstOrThrow()).contentFilterPlugin).toBeNull();
    expect(await rows(CYBERSECURE_PLUGIN)).toBe(0);
  });

  it("switching to CyberSecure keeps the same policy, writes nothing to the gateway, and its categories then apply", async () => {
    const rule = await filterRule("Safe", { FAMILY: true });
    await runReconcileOnce();
    const [policy] = ours();
    const before = await rows(UNIFI_PLUGIN);

    const preview = await previewFilterPlugin(CYBERSECURE_PLUGIN);
    expect(preview.rules).toEqual([{ ruleId: rule.id, notOffered: [], problems: [], entries: [] }]);

    const switched = await setFilterPlugin(CYBERSECURE_PLUGIN);
    expect(switched.change).not.toBeNull();
    expect(await rows(UNIFI_PLUGIN)).toBe(0);
    expect(await rows(CYBERSECURE_PLUGIN)).toBe(before);
    const writes = contentWrites();
    await runReconcileOnce();
    expect(contentWrites()).toBe(writes);

    await updateRule(session, rule.id, { filterValues: { FAMILY: true, GAMBLING: true } });
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({ _id: policy._id, categories: ["FAMILY", "GAMBLING"] });
  });

  it("switching back keeps a CyberSecure category on the rule, unsent, and a rule with only those loses its policy", async () => {
    await setFilterPlugin(CYBERSECURE_PLUGIN);
    const mixed = await filterRule("Mixed", { FAMILY: true, GAMBLING: true });
    const only = await filterRule("Only gambling", { GAMBLING: true });
    await runReconcileOnce();
    const mixedPolicy = ours().find((policy) => policy.name === "FamilyFi Mixed")!;
    expect(ours()).toHaveLength(2);

    const preview = await previewFilterPlugin(UNIFI_PLUGIN);
    const byRule = new Map(preview.rules.map((entry) => [entry.ruleId, entry]));
    expect(byRule.get(mixed.id)!.notOffered.map((item) => item.id)).toEqual(["GAMBLING"]);
    expect(byRule.get(mixed.id)!.entries.map((entry) => entry.change)).toEqual(["changed"]);
    expect(byRule.get(only.id)!.entries.map((entry) => entry.change)).toEqual(["removed"]);
    expect(byRule.get(only.id)!.problems).toEqual([]);

    await setFilterPlugin(UNIFI_PLUGIN);
    expect((await prisma().household.findFirstOrThrow()).contentFilterPlugin).toBeNull();
    await runReconcileOnce();
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({ _id: mixedPolicy._id, categories: ["FAMILY"] });
    const values = await ruleFilterValues(UNIFI_PLUGIN, [mixed.id, only.id]);
    expect(values.get(mixed.id)).toMatchObject({ FAMILY: true, GAMBLING: true });
    expect(values.get(only.id)).toMatchObject({ GAMBLING: true });

    // The editor shows the kept pick apart, and a save from an app that sends it back still works.
    const plan = await planRule({ id: mixed.id, name: "Mixed", groupIds: [groupId], mode: "always", filterValues: { FAMILY: true, GAMBLING: true } });
    expect(plan.notOffered?.map((item) => item.id)).toEqual(["GAMBLING"]);
    expect(plan.offer.items.some((item) => item.id === "GAMBLING")).toBe(false);
    expect(plan.problems).toEqual([]);
    await updateRule(session, mixed.id, { name: "Mixed again", filterValues: { FAMILY: true, GAMBLING: true } });
  });

  it("a gateway that refuses CyberSecure's categories shows a sync error and keeps the policy it had", async () => {
    const rule = await filterRule("Safe", { FAMILY: true });
    await runReconcileOnce();
    const [policy] = ours();
    await setFilterPlugin(CYBERSECURE_PLUGIN);
    client.state.refuseCyberSecureCategories = true;
    await updateRule(session, rule.id, { filterValues: { FAMILY: true, GAMBLING: true } });
    await runReconcileOnce();
    expect(ours()).toEqual([policy]);
    expect((await syncStatus()).failingCount).toBeGreaterThan(0);
    const run = await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } });
    expect(run).toMatchObject({ status: "partial", error: expect.stringContaining("GAMBLING needs CyberSecure") });
  });

  it("switching to the plugin in use changes nothing", async () => {
    expect(await setFilterPlugin(UNIFI_PLUGIN)).toEqual({ plugin: UNIFI_PLUGIN, change: null });
  });

  it("refuses a switch onto records the other plugin already holds", async () => {
    await filterRule("Safe", { FAMILY: true });
    const house = await prisma().household.findFirstOrThrow();
    await prisma().pluginValue.create({ data: { houseId: house.id, plugin: CYBERSECURE_PLUGIN, scope: "stray", key: "k", value: {} } });
    await expect(setFilterPlugin(CYBERSECURE_PLUGIN)).rejects.toMatchObject({ status: 409, code: "plugin_conflict" });
    expect((await prisma().household.findFirstOrThrow()).contentFilterPlugin).toBeNull();
  });

  it("reports whether the gateway shows CyberSecure", async () => {
    client.state.cybersecure = true;
    expect((await getFilterPluginSettings()).detected).toEqual({ cybersecure: true });
    client.state.cybersecure = false;
    expect((await getFilterPluginSettings()).detected).toEqual({ cybersecure: false });
  });
});
