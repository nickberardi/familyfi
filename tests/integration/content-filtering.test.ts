/**
 * The content filter plugin registry in a sync pass and in Settings › Content filtering. A household
 * from before plugins (no plugin stored) filters through UniFi exactly as before. Switching warns
 * first, removes what the old plugin made, and carries no filter rules over (C12). Against the mock
 * gateway only.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState, FamilyRole, GroupKind } from "@prisma/client";
import { SWITCH_WARNING } from "@/lib/content-filtering";
import { PROTECTIONS_RULE_ID } from "@/lib/rules";
import { getContentFiltering, inspectContentFilterPlugin, updateContentFiltering } from "@/server/content-filtering-settings";
import { prisma } from "@/server/db";
import { MOCK_PLUGIN_ID } from "@/server/filters/plugins/mock/plugin";
import { UNIFI_PLUGIN_ID } from "@/server/filters/plugins/unifi/plugin";
import { pluginSecrets } from "@/server/filters/registry";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { createRule, RuleCreateBody } from "@/server/rules";
import { INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const MAC = "02:00:00:00:00:41";
const escapePlugin = () => readFileSync(path.join(process.cwd(), "tests/fixtures/filter-plugins/escape.mjs"), "utf8");

describe("content filter plugin registry", () => {
  let client: ReturnType<typeof fixtureUnifiClient>;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    delete process.env.FAMILYFI_MODE;
  });

  async function filterRule(name = "Evenings") {
    const group = await prisma().group.create({ data: { kind: GroupKind.family, name: "Child", familyRole: FamilyRole.child } });
    await seedDevice({ mac: MAC, groupId: group.id, zoneId: INTERNAL_ZONE, assignment: AssignmentState.assigned });
    await createRule(RuleCreateBody.parse({ name, kind: "filter", groupIds: [group.id], picks: ["FAMILY"], mode: "always" }));
    return group;
  }

  const unifiContent = () => client.state.contentPolicies.filter((policy) => policy.name.includes("Evenings"));

  it("runs a household from before plugins through UniFi, as before", async () => {
    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(household.filterPluginId).toBeNull();
    expect((await getContentFiltering()).active).toMatchObject({ id: UNIFI_PLUGIN_ID, name: "UniFi", reviewed: true, settings: { fields: [] } });
    await filterRule();
    await runReconcileOnce();
    expect(unifiContent().map((policy) => [policy.enabled, policy.categories, policy.client_macs])).toEqual([[true, ["FAMILY"], [MAC]]]);
    expect(await prisma().providerObject.count({ where: { scope: "" } })).toBe(0);
    expect((await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } }))?.error).toBeNull();
  });

  it("warns before switching, then carries no filter rules over and filters through the new plugin", async () => {
    // The mock filter is offered only alongside the mock gateway.
    process.env.FAMILYFI_MODE = "test";
    await filterRule();
    await prisma().rule.upsert({ where: { id: PROTECTIONS_RULE_ID }, create: { id: PROTECTIONS_RULE_ID, name: "Household protections", kind: "filter", mode: "always", picks: ["ADVERTISEMENT", "workarounds"] }, update: { picks: ["ADVERTISEMENT", "workarounds"] } });
    await runReconcileOnce();
    expect(unifiContent()).toHaveLength(1);
    const workarounds = () => client.state.policies.filter((policy) => policy.name.includes("Block workarounds")).map((policy) => policy.id).sort();
    const workaroundPolicies = workarounds();
    expect(workaroundPolicies.length).toBeGreaterThan(0);

    await expect(updateContentFiltering({ pluginId: MOCK_PLUGIN_ID })).rejects.toMatchObject({ status: 409, code: "plugin_switch_unconfirmed", message: SWITCH_WARNING });
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).filterPluginId).toBeNull();

    const switched = await updateContentFiltering({ pluginId: MOCK_PLUGIN_ID, confirmSwitch: true });
    expect(switched.contentFiltering.active).toMatchObject({ id: MOCK_PLUGIN_ID, reviewed: true });
    expect(await prisma().rule.count({ where: { kind: "filter", id: { not: PROTECTIONS_RULE_ID } } })).toBe(0);
    expect((await prisma().rule.findUniqueOrThrow({ where: { id: PROTECTIONS_RULE_ID } })).picks).toEqual(["workarounds"]);
    // The next pass removes what UniFi's filter rules had, and keeps Block workarounds on the gateway.
    await runReconcileOnce();
    expect(unifiContent()).toEqual([]);
    expect(workarounds()).toEqual(workaroundPolicies);

    // A new rule goes through the mock plugin, on FamilyFi's record of what it made.
    const group = await prisma().group.findFirstOrThrow({ where: { name: "Child" } });
    await createRule(RuleCreateBody.parse({ name: "Mock rule", kind: "filter", groupIds: [group.id], picks: ["FAMILY"], mode: "always" }));
    await runReconcileOnce();
    // On the neutral store only (issue 618): FilterPluginObject is no longer written.
    const records = await prisma().providerObject.findMany({ where: { scope: "" } });
    expect(records.map((record) => record.providerId)).toEqual([MOCK_PLUGIN_ID]);
    expect(await prisma().filterPluginObject.count()).toBe(0);
    expect(client.state.contentPolicies.map((policy) => policy._id)).toContain(records[0]!.objectId);
    expect(await prisma().rulePolicy.count({ where: { objectKind: "content" } })).toBe(0);

    // Switching back deregisters the mock plugin: its object goes, with its record.
    await updateContentFiltering({ pluginId: UNIFI_PLUGIN_ID, confirmSwitch: true });
    expect(client.state.contentPolicies.map((policy) => policy._id)).not.toContain(records[0]!.objectId);
    expect(await prisma().providerObject.count({ where: { scope: "" } })).toBe(0);
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).filterPluginId).toBeNull();
  });

  it("installs an unreviewed plugin after its warning, keeps its secret encrypted, and never returns it", async () => {
    const source = escapePlugin();
    expect(await inspectContentFilterPlugin(source)).toEqual({ id: "example.escape", interfaceVersion: 1, reviewed: false, hosts: ["filter.example"], settings: { fields: [{ key: "token", label: "API token", kind: "secret" }] } });
    await updateContentFiltering({ source, values: { token: "plugin-token" }, confirmSwitch: true });
    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(household).toMatchObject({ filterPluginId: "example.escape", filterPluginSettings: {} });
    expect(Buffer.from(household.filterPluginSecretCiphertext!).toString("utf8")).not.toContain("plugin-token");
    expect(pluginSecrets(household)).toEqual({ token: "plugin-token" });
    const shown = await getContentFiltering();
    expect(shown.active).toMatchObject({ id: "example.escape", version: expect.stringMatching(/^sha256:[0-9a-f]{12}$/), reviewed: false, hosts: ["filter.example"], values: {}, secretsSet: ["token"] });
    expect(JSON.stringify(shown)).not.toContain("plugin-token");
    // Saving its settings again with the secret left empty keeps the stored one.
    await updateContentFiltering({ values: { token: "" } });
    expect(pluginSecrets(await prisma().household.findUniqueOrThrow({ where: { id: "default" } }))).toEqual({ token: "plugin-token" });
    // A pass runs it in its own process; FamilyFi carries on.
    await runReconcileOnce();
    expect((await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } }))?.finishedAt).not.toBeNull();
  });

  it("refuses a plugin it can't run, or one claiming a reviewed plugin's id, in plain words", async () => {
    await expect(inspectContentFilterPlugin(`export default () => ({ id: "example.future", interfaceVersion: 3, capabilities: { hosts: [] } });`)).rejects.toMatchObject({ status: 400, code: "plugin_version_unsupported", message: expect.stringContaining("built for interface version 3") });
    await expect(inspectContentFilterPlugin("export default 1;")).rejects.toMatchObject({ status: 400, code: "plugin_refused" });
    await expect(inspectContentFilterPlugin(escapePlugin().replace('"example.escape"', `"${UNIFI_PLUGIN_ID}"`))).rejects.toMatchObject({ code: "plugin_refused" });
    await expect(updateContentFiltering({ pluginId: "example.nowhere", confirmSwitch: true })).rejects.toMatchObject({ status: 400, code: "plugin_unknown" });
  });
  // C17 in a real pass: a plugin that can't start, or that crashes mid-pass, leaves FamilyFi running and every group unknown.
  const CRASHES_ON_LIST = `export default () => ({
    id: "example.crashes", interfaceVersion: 1,
    capabilities: { identity: "device", scope: { group: true, network: false }, policy: { schedule: true, state: true }, unsupported: [],
      failure: "open", resists: [], typicalApplySeconds: 10, writes: { perMinute: 30 }, hosts: [] },
    plan: () => ({ policies: [], refused: [] }), status: async () => ({ kind: "ok" }), observe: async () => "observed",
    catalog: async () => [], manage: () => null, list: async () => { process.exit(70); },
    create: async () => { throw new Error("unused"); }, update: async () => { throw new Error("unused"); }, remove: async () => {}, deregister: async () => {},
  });`;

  it.each([
    ["can't start", "export default 1;"],
    ["crashes mid-pass", CRASHES_ON_LIST],
  ])("leaves every group unknown when the plugin %s, and finishes the pass", async (_, source) => {
    const group = await filterRule();
    await prisma().group.update({ where: { id: group.id }, data: { protection: "observed" } });
    await prisma().household.update({ where: { id: "default" }, data: { filterPluginId: "example.crashes", filterPluginSource: source } });
    await runReconcileOnce();
    expect((await prisma().group.findUniqueOrThrow({ where: { id: group.id } })).protection).toBe("unknown");
    const run = await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } });
    expect(run?.finishedAt).not.toBeNull();
    expect(run?.error).toBeTruthy();
  });
});
