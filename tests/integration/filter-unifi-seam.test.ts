/**
 * Sync through the UniFi content filter plugin: the rules section of a pass plans, creates,
 * updates and removes through the plugin; one object per rule per group, with the first pass after
 * upgrade replacing a combined policy through create, then delete; writes in the queue's order;
 * ownership of content-filter objects in the database; and the tier Settings shows.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IpVersion, PolicyOperationIntent } from "@prisma/client";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { databaseOwnership, UnifiFilterPlugin } from "@/server/filters/plugins/unifi/plugin";
import { connectionIdentity } from "@/server/unifi/connection";
import { forgetGatewayTier } from "@/server/unifi/content-filter-tier";
import { getUnifiSettings } from "@/server/unifi-settings";
import { internetBlockPolicy } from "@/server/unifi/payloads";
import type { ContentPolicyWrite } from "@/server/unifi/types";
import { configureConnectedHousehold, createFamilyGroup, INTERNAL_ZONE, resetDatabase, seedDevice, SITE_ID } from "../helpers/db";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";

const perMinute = vi.hoisted(() => ({ value: null as number | null }));
vi.mock("@/server/filters/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/filters/queue")>();
  return { ...actual, queueWrites: ((pending, limit, now) => actual.queueWrites(pending, perMinute.value ?? limit, now)) as typeof actual.queueWrites };
});

const KID = "02:00:00:00:00:31";
const TEEN = "02:00:00:00:00:32";

const content = (overrides: Partial<ContentPolicyWrite> = {}): ContentPolicyWrite => ({
  name: "FamilyFi Filter",
  enabled: true,
  client_macs: [KID],
  network_ids: [],
  categories: ["FAMILY"],
  allow_list: [],
  block_list: [],
  safe_search: [],
  schedule: { mode: "ALWAYS" },
  ...overrides,
});

async function household() {
  const kid = await createFamilyGroup("Kid");
  const teen = await prisma().group.create({ data: { kind: "family", name: "Teen", familyRole: "teen" } });
  await seedDevice({ mac: KID, groupId: kid.id });
  await seedDevice({ mac: TEEN, groupId: teen.id });
  const rule = await prisma().rule.create({
    data: { name: "No games", kind: "category", mode: "always", targetIds: [8], groups: { create: [{ groupId: kid.id }, { groupId: teen.id }] } },
  });
  return { kid, teen, rule, identity: connectionIdentity(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })) };
}

const ruleRows = (ruleId: string) => prisma().rulePolicy.findMany({ where: { ruleId }, orderBy: { groupKey: "asc" } });

describe("sync through the UniFi plugin", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    forgetGatewayTier();
    perMinute.value = null;
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    vi.restoreAllMocks();
  });

  it("plans and writes rules through the plugin, one object per rule per group", async () => {
    const plan = vi.spyOn(UnifiFilterPlugin.prototype, "plan");
    const create = vi.spyOn(UnifiFilterPlugin.prototype, "create");
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { kid, teen, rule } = await household();
    await runReconcileOnce();
    expect(plan).toHaveBeenCalled();
    const rows = await ruleRows(rule.id);
    expect(rows.map((row) => [row.groupKey, row.objectKind])).toEqual([kid.id, teen.id].sort().map((id) => [id, "firewall"]));
    expect(create.mock.calls.filter(([policy]) => policy.key.startsWith(`rule:${rule.id}:`))).toHaveLength(2);
    for (const row of rows) {
      const policy = client.state.policies.find((item) => item.id === row.unifiPolicyId)!;
      expect(policyMacs(policy)).toEqual([row.groupKey === kid.id ? KID : TEEN]);
    }
    // The plugin's creates are its evidence, by kind.
    expect(await prisma().policyOperation.count({ where: { intent: PolicyOperationIntent.create, status: "applied", objectKind: "firewall" } })).toBeGreaterThanOrEqual(2);
  });

  it("lifts one group by writing its own object only, before any other write of the pass", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { kid, teen, rule } = await household();
    await runReconcileOnce();
    const teenPolicy = (await ruleRows(rule.id)).find((row) => row.groupKey === teen.id)!.unifiPolicyId!;
    const before = JSON.stringify(client.state.policies.find((policy) => policy.id === teenPolicy));
    await prisma().ruleGroup.updateMany({ where: { ruleId: rule.id, groupId: kid.id }, data: { pauseActive: true } });
    await prisma().rule.create({ data: { name: "No video", kind: "category", mode: "always", targetIds: [4], groups: { create: [{ groupId: teen.id }] } } });
    client.calls.length = 0;
    await runReconcileOnce();
    const writes = client.calls.filter((call) => call.method !== "GET");
    expect(writes[0]).toMatchObject({ method: "PUT" });
    expect(writes.filter((call) => call.method === "PUT").map((call) => call.path)).toEqual([expect.stringContaining((await ruleRows(rule.id)).find((row) => row.groupKey === kid.id)!.unifiPolicyId!)]);
    expect(JSON.stringify(client.state.policies.find((policy) => policy.id === teenPolicy))).toBe(before);
  });

  it("holds writes past the plugin's limit a minute for the next pass", async () => {
    perMinute.value = 1;
    const timers = vi.spyOn(globalThis, "setTimeout");
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await household();
    const written = async () => (await prisma().rulePolicy.findMany({ where: { unifiPolicyId: { not: null } } })).length;
    await runReconcileOnce();
    // Bedtime and the two groups' No games: one this minute, the rest on the next pass.
    expect(await written()).toBe(1);
    // It asks for that pass a minute on, once.
    const next = timers.mock.calls.filter(([, delay]) => delay === 60_000);
    expect(next).toHaveLength(1);
    (next[0]![0] as () => void)();
    perMinute.value = null;
    await runReconcileOnce();
    expect(await written()).toBe(3);
  });

  it("records a lost create's policy when the plan asks for it again, rather than make a second", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { kid, rule } = await household();
    await runReconcileOnce();
    const row = (await ruleRows(rule.id)).find((item) => item.groupKey === kid.id)!;
    // As if the create's answer was lost: the policy is on the gateway, and nothing records it.
    await prisma().rulePolicy.delete({ where: { id: row.id } });
    const sent = { ...client.state.policies.find((policy) => policy.id === row.unifiPolicyId)!, id: undefined };
    await prisma().policyOperation.updateMany({ where: { unifiPolicyId: row.unifiPolicyId }, data: { status: "pending", unifiPolicyId: null, payload: sent as object } });
    client.calls.length = 0;
    await runReconcileOnce();
    expect(client.calls.filter((call) => call.method === "POST")).toEqual([]);
    expect((await ruleRows(rule.id)).find((item) => item.groupKey === kid.id)?.unifiPolicyId).toBe(row.unifiPolicyId);
  });

  it("replaces a rule's combined policy from before with one per group, creating first and deleting after", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { rule, identity } = await household();
    await runReconcileOnce();
    // As the last release left it: one policy for both groups, recorded with no group.
    for (const row of await ruleRows(rule.id)) {
      client.state.policies = client.state.policies.filter((policy) => policy.id !== row.unifiPolicyId);
    }
    await prisma().rulePolicy.deleteMany({ where: { ruleId: rule.id } });
    const combined = await client.createPolicy(SITE_ID, internetBlockPolicy({ name: "FamilyFi No games", sourceZoneId: INTERNAL_ZONE, destinationZoneId: "ext", macAddresses: [KID, TEEN], enabled: true }));
    await prisma().rulePolicy.create({
      data: { ruleId: rule.id, windowKey: "always", connectionIdentity: identity, siteId: SITE_ID, zoneId: INTERNAL_ZONE, unifiPolicyId: combined.id, ipVersion: IpVersion.dual, desiredFingerprint: "old", desiredRevision: 1 },
    });
    client.calls.length = 0;
    await runReconcileOnce();
    expect(client.state.policies.some((policy) => policy.id === combined.id)).toBe(false);
    const rows = await ruleRows(rule.id);
    expect(rows.map((row) => row.groupKey).every(Boolean)).toBe(true);
    expect(rows).toHaveLength(2);
    const writes = client.calls.filter((call) => call.method !== "GET").map((call) => call.method);
    expect(writes.lastIndexOf("POST")).toBeLessThan(writes.indexOf("DELETE"));
  });

  it("keeps a rule's combined policy while its replacements wait for the next minute", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { rule, identity } = await household();
    await runReconcileOnce();
    for (const row of await ruleRows(rule.id)) client.state.policies = client.state.policies.filter((policy) => policy.id !== row.unifiPolicyId);
    await prisma().rulePolicy.deleteMany({ where: { ruleId: rule.id } });
    const combined = await client.createPolicy(SITE_ID, internetBlockPolicy({ name: "FamilyFi No games", sourceZoneId: INTERNAL_ZONE, destinationZoneId: "ext", macAddresses: [KID, TEEN], enabled: true }));
    await prisma().rulePolicy.create({
      data: { ruleId: rule.id, windowKey: "always", connectionIdentity: identity, siteId: SITE_ID, zoneId: INTERNAL_ZONE, unifiPolicyId: combined.id, ipVersion: IpVersion.dual, desiredFingerprint: "old", desiredRevision: 1 },
    });
    perMinute.value = 1;
    await runReconcileOnce();
    expect(client.state.policies.some((policy) => policy.id === combined.id)).toBe(true);
    perMinute.value = null;
    await runReconcileOnce();
    expect(client.state.policies.some((policy) => policy.id === combined.id)).toBe(false);
    expect((await ruleRows(rule.id)).map((row) => row.groupKey).every(Boolean)).toBe(true);
  });

  it("keeps a rule's combined policy when one of its replacements fails to create", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { rule, identity } = await household();
    await runReconcileOnce();
    for (const row of await ruleRows(rule.id)) client.state.policies = client.state.policies.filter((policy) => policy.id !== row.unifiPolicyId);
    await prisma().rulePolicy.deleteMany({ where: { ruleId: rule.id } });
    const combined = await client.createPolicy(SITE_ID, internetBlockPolicy({ name: "FamilyFi No games", sourceZoneId: INTERNAL_ZONE, destinationZoneId: "ext", macAddresses: [KID, TEEN], enabled: true }));
    await prisma().rulePolicy.create({
      data: { ruleId: rule.id, windowKey: "always", connectionIdentity: identity, siteId: SITE_ID, zoneId: INTERNAL_ZONE, unifiPolicyId: combined.id, ipVersion: IpVersion.dual, desiredFingerprint: "old", desiredRevision: 1 },
    });
    const create = client.createPolicy.bind(client);
    let refused = false;
    vi.spyOn(client, "createPolicy").mockImplementation(async (...args: Parameters<typeof create>) => {
      if (!refused) {
        refused = true;
        throw new Error("The gateway refused the policy.");
      }
      return create(...args);
    });
    await runReconcileOnce();
    expect(refused).toBe(true);
    expect(client.state.policies.some((policy) => policy.id === combined.id)).toBe(true);
    vi.mocked(client.createPolicy).mockRestore();
    await runReconcileOnce();
    expect(client.state.policies.some((policy) => policy.id === combined.id)).toBe(false);
  });

  it("sends only the writes due now and never more than the limit in a minute", async () => {
    perMinute.value = 1;
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { kid, teen, rule } = await household();
    await runReconcileOnce();
    perMinute.value = null;
    await runReconcileOnce();
    // Pause both groups: two lifts, and a limit of one a minute.
    await prisma().ruleGroup.updateMany({ where: { ruleId: rule.id, groupId: { in: [kid.id, teen.id] } }, data: { pauseActive: true } });
    perMinute.value = 1;
    client.calls.length = 0;
    await runReconcileOnce();
    expect(client.calls.filter((call) => call.method !== "GET")).toHaveLength(1);
  });

  it("leaves changes pending while some of their writes wait for the next pass", async () => {
    perMinute.value = 1;
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await household();
    const change = await prisma().changeResult.create({ data: { status: "pending", requestedRevision: 0, scope: "rules" } });
    await runReconcileOnce();
    expect((await prisma().changeResult.findUniqueOrThrow({ where: { id: change.id } })).status).toBe("pending");
    expect((await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } })).status).not.toBe("applied");
    perMinute.value = null;
    await runReconcileOnce();
    expect((await prisma().changeResult.findUniqueOrThrow({ where: { id: change.id } })).status).toBe("applied");
  });

  it("settles a lost content-filter create and sweeps it once nothing records it", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { identity } = await household();
    const lost = await client.createContentPolicy(SITE_ID, content());
    const parent = await client.createContentPolicy(SITE_ID, content({ name: "Parent's own", categories: ["MALWARE"] }));
    const old = new Date(Date.now() - 60 * 60_000);
    await prisma().policyOperation.createMany({
      data: [
        { intent: PolicyOperationIntent.create, connectionIdentity: identity, siteId: SITE_ID, objectKind: "content", payload: content() as object, status: "pending" },
        { intent: PolicyOperationIntent.create, connectionIdentity: identity, siteId: SITE_ID, objectKind: "content", payload: content({ name: "Never made" }) as object, status: "pending", createdAt: old },
      ],
    });
    await runReconcileOnce();
    expect((await client.listContentPolicies(SITE_ID)).map((policy) => policy._id)).toEqual([parent._id]);
    const operations = await prisma().policyOperation.findMany({ where: { objectKind: "content" }, orderBy: { createdAt: "asc" } });
    expect(operations.map((operation) => [operation.status, operation.unifiPolicyId])).toEqual([
      ["failed", null],
      ["removed", lost._id],
    ]);
  });

  it("removes a content-filter object no rule plans any more, through the plugin", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const { rule, kid, identity } = await household();
    const object = await client.createContentPolicy(SITE_ID, content());
    await prisma().rulePolicy.create({
      data: { ruleId: rule.id, windowKey: "content", groupKey: kid.id, objectKind: "content", connectionIdentity: identity, siteId: SITE_ID, zoneId: "", unifiPolicyId: object._id, desiredFingerprint: "x", desiredRevision: 1 },
    });
    await runReconcileOnce();
    expect(await client.listContentPolicies(SITE_ID)).toEqual([]);
    expect(await prisma().rulePolicy.count({ where: { objectKind: "content" } })).toBe(0);
  });

  it("deregisters every object on record and every lost create, from the database, and nothing else", async () => {
    const client = fixtureUnifiClient();
    const { identity } = await household();
    const plugin = new UnifiFilterPlugin({ client, siteId: SITE_ID, timezone: "America/New_York", ownership: databaseOwnership({ connectionIdentity: identity, siteId: SITE_ID }), hosts: [] });
    const parent = await client.createContentPolicy(SITE_ID, content({ name: "Parent's own", categories: ["MALWARE"] }));
    const made = await plugin.create({ key: "k", entryKeys: ["k"], kind: "unifi.content_policy", name: "FamilyFi Filter", body: content(), owned: [], reason: { code: "sync", serviceText: "x", changeId: "1" } });
    await plugin.update(made.id, { key: "k", entryKeys: ["k"], kind: "unifi.content_policy", name: "FamilyFi Filter", body: content({ categories: ["FAMILY", "ADVERTISEMENT"] }), owned: [], reason: { code: "sync", serviceText: "x", changeId: "2" } });
    const lost = await client.createContentPolicy(SITE_ID, content({ client_macs: [TEEN] }));
    await prisma().policyOperation.create({
      data: { intent: PolicyOperationIntent.create, connectionIdentity: identity, siteId: SITE_ID, objectKind: "content", payload: content({ client_macs: [TEEN] }) as object, status: "pending" },
    });
    await expect(plugin.create({ key: "bad", entryKeys: [], kind: "unifi.content_policy", name: "", body: content({ categories: [] }), owned: [], reason: { code: "sync", serviceText: "x", changeId: "3" } })).rejects.toThrow();
    await plugin.deregister({ code: "deregister", serviceText: "off", changeId: "d" });
    expect((await client.listContentPolicies(SITE_ID)).map((policy) => policy._id)).toEqual([parent._id]);
    expect(lost._id).not.toBe(parent._id);
    expect(await prisma().policyOperation.count({ where: { objectKind: "content", status: { in: ["pending", "applied"] } } })).toBe(1);
  });

  it("shows the gateway's tier in Settings once a sync has read it, and the household's override over it", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await prisma().household.update({ where: { id: "default" }, data: { unifiKeyLastFour: "abcd" } });
    vi.spyOn(client, "listNetworks").mockResolvedValue([]);
    expect((await getUnifiSettings()).contentFilterTier).toBeNull();
    await runReconcileOnce();
    expect((await getUnifiSettings()).contentFilterTier).toBe("free");
    await prisma().household.update({ where: { id: "default" }, data: { contentFilterTier: "full" } });
    expect((await getUnifiSettings()).contentFilterTier).toBe("full");
  });
});
