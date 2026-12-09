import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GroupKind, PolicyObjectKind, PolicyOperationIntent, PolicyOwnerScope, RuleKind } from "@prisma/client";
import { prisma } from "@/server/db";
import { databaseStore } from "@/server/filters/apply";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { connectionIdentity } from "@/server/unifi/connection";
import { providerStore } from "@/server/plugins/ownership";
import { appPolicyRecords, operationRecords, rulePolicyRecords } from "@/server/plugins/unifi/records";
import { policyOnRecord } from "@/server/unifi/policy-ownership";
import { INTERNAL_ZONE, SITE_ID, configureConnectedHousehold, createFamilyGroup, resetDatabase } from "../helpers/db";
import { expectStoresInStep } from "../helpers/ownership";
import { fixtureUnifiClient } from "../helpers/unifi-world";

async function identity(): Promise<string> {
  return connectionIdentity(await prisma().household.findUniqueOrThrow({ where: { id: "default" } }));
}

async function seedEveryKind() {
  const scope = await identity();
  const base = { connectionIdentity: scope, siteId: SITE_ID, zoneId: INTERNAL_ZONE, desiredRevision: 1 };
  const group = await prisma().group.create({ data: { kind: GroupKind.things, name: "Toys" } });
  const gone = await prisma().group.create({ data: { kind: GroupKind.things, name: "Gone" } });
  const rule = await prisma().rule.create({ data: { name: "Games", kind: RuleKind.category, targetIds: [1] } });
  await prisma().appPolicy.create({ data: { ...base, unifiPolicyId: "app-1", ownerScope: PolicyOwnerScope.quarantine, ipVersion: "dual", desiredFingerprint: "q" } });
  await prisma().appPolicy.create({ data: { ...base, unifiPolicyId: "app-2", ownerScope: PolicyOwnerScope.group, groupId: group.id, ipVersion: "dual", desiredFingerprint: "g" } });
  await prisma().appPolicy.create({ data: { ...base, unifiPolicyId: "app-3", ownerScope: PolicyOwnerScope.group, groupId: gone.id, ipVersion: "dual", desiredFingerprint: "o" } });
  await prisma().rulePolicy.create({ data: { ...base, ruleId: rule.id, unifiPolicyId: "rule-1", groupKey: group.id, desiredFingerprint: "r1" } });
  await prisma().rulePolicy.create({ data: { ...base, ruleId: rule.id, unifiPolicyId: "rule-2", groupKey: "network", objectKind: PolicyObjectKind.content, desiredFingerprint: "r2" } });
  await prisma().filterPluginObject.create({ data: { pluginId: "familyfi.mock", key: "entry:a", objectId: "mock-1", fingerprint: "m" } });
  await prisma().policyOperation.create({ data: { connectionIdentity: scope, siteId: SITE_ID, intent: PolicyOperationIntent.create, objectKind: PolicyObjectKind.firewall, payload: { name: "x" }, status: "pending" } });
  await prisma().policyOperation.create({ data: { connectionIdentity: scope, siteId: SITE_ID, intent: PolicyOperationIntent.create, unifiPolicyId: "app-1", status: "applied" } });
  // The group delete sets the policy's group to null: an orphan the next sync removes.
  await prisma().group.delete({ where: { id: gone.id } });
  return { group, rule };
}

describe("neutral ownership store (issue 618, issue 606 part A)", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
  });

  afterEach(() => setReconcileClientForTests(undefined));

  it("fills the new tables one to one from every old row kind, keeping ids, keys and fingerprints", async () => {
    await seedEveryKind();
    // As on a database at the previous release: only the old tables hold anything.
    await prisma().providerObject.deleteMany();
    await prisma().providerOperation.deleteMany();
    await prisma().$executeRawUnsafe(`SELECT "familyfi_fill_provider_ownership"()`);

    expect(await prisma().providerObject.count()).toBe(
      (await prisma().rulePolicy.count()) + (await prisma().appPolicy.count()) + (await prisma().filterPluginObject.count()),
    );
    expect(await prisma().providerOperation.count()).toBe(await prisma().policyOperation.count());
    await expectStoresInStep();
    const rule = await prisma().rulePolicy.findFirstOrThrow({ where: { unifiPolicyId: "rule-1" } });
    const copied = await prisma().providerObject.findUniqueOrThrow({ where: { id: rule.id } });
    expect(copied).toMatchObject({ capability: "network_blocking", ruleId: rule.ruleId, groupId: rule.groupKey });
    expect(copied.payload).toEqual({ table: "RulePolicy", zoneId: INTERNAL_ZONE, ipVersion: "dual", windowKey: "always", groupKey: rule.groupKey });
    expect(await prisma().providerObject.findFirstOrThrow({ where: { objectId: "rule-2" } })).toMatchObject({ capability: "content_filtering", groupId: null });
    const pending = await prisma().providerOperation.findFirstOrThrow({ where: { status: "pending" } });
    expect(pending.payload).toEqual({ name: "x" });
  });

  it("records a content filter plugin's objects in the neutral store only, never FilterPluginObject (issue 618)", async () => {
    const store = databaseStore("familyfi.mock");
    await store.put({ key: "entry:a", objectId: "mock-1", fingerprint: "m1" });
    await store.put({ key: "entry:a", objectId: "mock-2", fingerprint: "m2" });
    await store.put({ key: "entry:b", objectId: "mock-3", fingerprint: "m3" });
    expect(await store.all()).toEqual(expect.arrayContaining([{ key: "entry:a", objectId: "mock-2", fingerprint: "m2" }, { key: "entry:b", objectId: "mock-3", fingerprint: "m3" }]));
    expect(await prisma().providerObject.count({ where: { providerId: "familyfi.mock", scope: "", capability: "content_filtering" } })).toBe(2);
    await store.drop("entry:a");
    expect((await store.all()).map((record) => record.key)).toEqual(["entry:b"]);
    expect(await prisma().filterPluginObject.count()).toBe(0);
  });

  it("keeps both stores in step across create, update, delete and a lost create", async () => {
    const { group, rule } = await seedEveryKind();
    await expectStoresInStep();

    await prisma().rulePolicy.updateMany({ where: { unifiPolicyId: "rule-1" }, data: { desiredFingerprint: "r1b", desiredRevision: 2, observedEnabled: false, lastError: "x" } });
    await prisma().appPolicy.updateMany({ where: { unifiPolicyId: "app-2" }, data: { gatewayDrift: [{ field: "enabled" }] } });
    // The old plugin table still mirrors while it holds rows from before (no writer uses it now).
    await prisma().filterPluginObject.update({ where: { pluginId_key: { pluginId: "familyfi.mock", key: "entry:a" } }, data: { objectId: "mock-2", fingerprint: "m2" } });
    await prisma().filterPluginObject.create({ data: { pluginId: "familyfi.mock", key: "entry:b", objectId: "mock-3", fingerprint: "m3" } });
    await expectStoresInStep();

    // A lost create: recorded pending, then found on the gateway and settled applied.
    const lost = await prisma().policyOperation.findFirstOrThrow({ where: { status: "pending" } });
    await prisma().policyOperation.update({ where: { id: lost.id }, data: { status: "applied", unifiPolicyId: "found-1", payload: undefined } });
    await expectStoresInStep();

    await prisma().filterPluginObject.deleteMany({ where: { pluginId: "familyfi.mock", key: "entry:a" } });
    await prisma().appPolicy.deleteMany({ where: { unifiPolicyId: "app-2" } });
    await prisma().group.delete({ where: { id: group.id } });
    await prisma().rule.delete({ where: { id: rule.id } });
    await prisma().policyOperation.deleteMany({ where: { id: lost.id } });
    await expectStoresInStep();
    expect(await prisma().providerObject.count({ where: { objectId: { startsWith: "rule-" } } })).toBe(0);
  });

  it("records a second AppPolicy row with a taken key as a duplicate instead of failing the write", async () => {
    const scope = await identity();
    const group = await prisma().group.create({ data: { kind: GroupKind.things, name: "Toys" } });
    const row = { connectionIdentity: scope, siteId: SITE_ID, zoneId: INTERNAL_ZONE, desiredRevision: 1, ownerScope: PolicyOwnerScope.group, groupId: group.id, ipVersion: "dual" as const, desiredFingerprint: "g" };
    await prisma().appPolicy.create({ data: { ...row, unifiPolicyId: "app-1" } });
    const second = await prisma().appPolicy.create({ data: { ...row, unifiPolicyId: "app-2", createdAt: new Date(Date.now() + 1000) } });
    expect(await prisma().providerObject.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ key: `duplicate:${second.id}` });
    await expectStoresInStep();
    // And so does the fill on a database that already held both.
    await prisma().providerObject.deleteMany();
    await prisma().$executeRawUnsafe(`SELECT "familyfi_fill_provider_ownership"()`);
    expect(await prisma().providerObject.count()).toBe(2);
  });

  it("gives a duplicate the real key once its holder goes, and re-keys every row oldest first (PR6)", async () => {
    const scope = await identity();
    const group = await prisma().group.create({ data: { kind: GroupKind.things, name: "Toys" } });
    const row = { connectionIdentity: scope, siteId: SITE_ID, zoneId: INTERNAL_ZONE, desiredRevision: 1, ownerScope: PolicyOwnerScope.group, groupId: group.id, ipVersion: "dual" as const, desiredFingerprint: "g" };
    // One base time: offsets from the clock read at each step would reorder the rows on a slow run.
    const base = Date.now();
    const first = await prisma().appPolicy.create({ data: { ...row, unifiPolicyId: "app-1", createdAt: new Date(base) } });
    const second = await prisma().appPolicy.create({ data: { ...row, unifiPolicyId: "app-2", createdAt: new Date(base + 1000) } });
    const key = `group:${group.id}|${INTERNAL_ZONE}`;
    expect(await prisma().providerObject.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ key: `duplicate:${second.id}`, payload: expect.objectContaining({ plannedKey: key }) });

    // A group delete moves both to the deleted group's real key, oldest first.
    await prisma().group.delete({ where: { id: group.id } });
    const orphanKey = `group:null|${INTERNAL_ZONE}`;
    expect(await prisma().providerObject.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ key: orphanKey });
    expect(await prisma().providerObject.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ key: `duplicate:${second.id}` });
    await expectStoresInStep();

    await prisma().appPolicy.delete({ where: { id: first.id } });
    expect(await prisma().providerObject.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ key: orphanKey });
    await expectStoresInStep();

    // The migration's re-key, on keys an earlier trigger wrote: the oldest row takes the real key.
    await prisma().appPolicy.create({ data: { ...row, groupId: null, unifiPolicyId: "app-3", createdAt: new Date(base - 1000) } });
    await prisma().providerObject.updateMany({ where: { objectId: "app-2" }, data: { key: "orphan:old" } });
    await prisma().$executeRawUnsafe(`SELECT "familyfi_rekey_app_policies"()`);
    expect(await prisma().providerObject.findFirstOrThrow({ where: { objectId: "app-3" } })).toMatchObject({ key: orphanKey });
    expect(await prisma().providerObject.findFirstOrThrow({ where: { objectId: "app-2" } })).toMatchObject({ key: `duplicate:${second.id}` });
    await expectStoresInStep();
  });

  it("reads ownership from the neutral store, in the old rows' shape (PR6)", async () => {
    await seedEveryKind();
    const scope = { connectionIdentity: await identity(), siteId: SITE_ID };
    const apps = await prisma().appPolicy.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    expect(await appPolicyRecords(scope)).toEqual(apps);
    const rules = await prisma().rulePolicy.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    expect(await rulePolicyRecords(scope)).toEqual(rules);
    const operations = await prisma().policyOperation.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    expect(await operationRecords(scope)).toEqual(
      operations.map((row) => ({ id: row.id, intent: row.intent, appPolicyId: row.appPolicyId, objectKind: row.objectKind, payload: row.payload, payloadFingerprint: row.payloadFingerprint, unifiPolicyId: row.unifiPolicyId, status: row.status, createdAt: row.createdAt })),
    );

    // The ownership guard asks the neutral store: a record only the old table holds is not on record.
    const ownerScope = { connectionIdentity: scope.connectionIdentity, siteId: SITE_ID };
    expect(await policyOnRecord(ownerScope, SITE_ID, "app-2")).toBe(true);
    await prisma().providerObject.deleteMany({ where: { objectId: "app-2" } });
    expect(await policyOnRecord(ownerScope, SITE_ID, "app-2")).toBe(false);
  });

  it("leaves old and new stores identical after sync passes", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await createFamilyGroup();
    expect(await runReconcileOnce()).toBe(true);
    expect(await prisma().providerObject.count()).toBeGreaterThan(0);
    await expectStoresInStep();
    await prisma().group.deleteMany();
    expect(await runReconcileOnce()).toBe(true);
    await expectStoresInStep();
  });

  it("serves a provider's records through the neutral store", async () => {
    const store = providerStore("familyfi.mock", "");
    await store.put({ key: "entry:a", objectId: "mock-1", fingerprint: "m" });
    expect(await store.all()).toEqual([{ key: "entry:a", objectId: "mock-1", fingerprint: "m" }]);
    const id = await store.begin({ capability: "content_filtering", intent: PolicyOperationIntent.create, payload: { a: 1 } });
    await store.settle(id, "applied", "mock-1");
    expect(await prisma().providerOperation.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "applied", objectId: "mock-1", payload: null });
    await store.drop("entry:a");
    expect(await store.all()).toEqual([]);
  });
});
