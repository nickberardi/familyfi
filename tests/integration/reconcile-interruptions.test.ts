/**
 * What a sync pass leaves behind when FamilyFi stops part-way through it, or when the gateway makes
 * a change and its answer never arrives. The next pass must finish the job: never drop a block that
 * should hold, never leave one behind that nobody owns, and never blame a parent for its own write.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignmentState, ChangeStatus, RuleKind, RuleMode } from "@prisma/client";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests, setReconcileLockForTests } from "@/server/reconciliation";
import { deleteGroup } from "@/server/groups";
import { deleteRule } from "@/server/rule-lifts";
import { UnifiHttpError } from "@/server/unifi/errors";
import type { MockUnifiClient } from "@/server/unifi/mock";
import { categories } from "../helpers/filter-values";
import { configureConnectedHousehold, createFamilyGroup, policyRecords, resetDatabase, seedContentRule } from "../helpers/db";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";

const MAC = "02:00:00:00:00:01";
const OTHER_MAC = "02:00:00:00:00:03";

type Model = "appPolicy" | "rulePolicy" | "policyOperation" | "pluginValue";
type Write = "create" | "update" | "upsert";

const refused = () => new UnifiHttpError(400, "POST", "/v1/sites/x/firewall/policies", "refused");
const wrote = (client: MockUnifiClient, method: string) => () => client.calls.some((call) => call.method === method);

/**
 * Runs a pass in a process that stops just before the first `model.write` made once `when` holds:
 * that write and everything after it never happen, and the stopped process's lock lapses.
 */
async function stopBefore(model: Model, write: Write, when: () => boolean) {
  const delegate = prisma()[model] as unknown as Record<Write, (...args: unknown[]) => unknown>;
  const real = delegate[write].bind(delegate);
  let stopped!: () => void;
  const reached = new Promise<void>((resolve) => (stopped = resolve));
  const spy = vi.spyOn(delegate, write).mockImplementation((...args: unknown[]) => {
    if (!when()) return real(...args);
    stopped();
    return new Promise(() => {});
  });
  const pass = runReconcileOnce();
  expect(await Promise.race([reached.then(() => "stopped"), pass.then(() => "finished")])).toBe("stopped");
  spy.mockRestore();
  await prisma().reconciliationLock.updateMany({ data: { owner: "stopped", expiresAt: new Date(0) } });
}

/** The first `model.write` once `when` holds fails, as when the database drops the connection. */
function failOnce(model: Model, write: Write, when: () => boolean) {
  const delegate = prisma()[model] as unknown as Record<Write, (...args: unknown[]) => unknown>;
  const real = delegate[write].bind(delegate);
  let failed = false;
  vi.spyOn(delegate, write).mockImplementation((...args: unknown[]) => {
    if (failed || !when()) return real(...args);
    failed = true;
    return Promise.reject(new Error("connection terminated"));
  });
}

async function pauseGroup(groupId: string) {
  return prisma().rule.create({
    data: { name: "Betsy's Internet Pause", kind: RuleKind.internet, mode: RuleMode.always, systemGroupId: groupId, groups: { create: [{ groupId }] } },
  });
}

const join = (mac: string, groupId: string) => prisma().device.update({ where: { mac }, data: { groupId, assignment: AssignmentState.assigned } });
const leave = (mac: string) => prisma().device.update({ where: { mac }, data: { groupId: null, assignment: AssignmentState.quarantined } });

/** The policies on the gateway that weren't there when the household was set up. */
function ours(client: MockUnifiClient, before: ReadonlySet<string>) {
  return client.state.policies.filter((policy) => !before.has(policy.id));
}

describe("a pass that stops part-way, or whose answer is lost", () => {
  let client: MockUnifiClient;
  let before: ReadonlySet<string>;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    before = new Set(client.state.policies.map((policy) => policy.id));
    setReconcileClientForTests(client);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setReconcileClientForTests(undefined);
    setReconcileLockForTests(undefined);
  });

  /** A synced household whose first device has just joined a paused group. */
  async function newlyPausedGroup() {
    await runReconcileOnce();
    client.calls.length = 0;
    const group = await createFamilyGroup();
    // Its Bedtime would add a policy of its own.
    await prisma().rule.deleteMany({ where: { systemGroupId: null, groups: { some: { groupId: group.id } } } });
    const block = await pauseGroup(group.id);
    await join(MAC, group.id);
    return { group, block };
  }

  const blocking = (mac: string) => ours(client, before).filter((policy) => policy.enabled && !policy.destination.trafficFilter && policyMacs(policy).includes(mac));

  describe("creating a policy", () => {
    it("keeps the block it made before it stopped, when the gateway then refuses a new one", async () => {
      const { block } = await newlyPausedGroup();
      await stopBefore("rulePolicy", "create", wrote(client, "POST"));
      const [made] = blocking(MAC);
      expect(made).toBeDefined();

      client.createError = refused();
      await runReconcileOnce();

      expect(blocking(MAC).map((policy) => policy.id)).toEqual([made.id]);
      expect((await policyRecords(block.id)).map((record) => record.unifiPolicyId)).toEqual([made.id]);
    });

    it("keeps the quarantine it made before it stopped, when the gateway then refuses a new one", async () => {
      await stopBefore("appPolicy", "create", wrote(client, "POST"));
      const [made] = ours(client, before);
      expect(made).toBeDefined();

      client.createError = refused();
      await runReconcileOnce();

      expect(ours(client, before).map((policy) => policy.id)).toContain(made.id);
      expect((await prisma().appPolicy.findMany()).map((row) => row.unifiPolicyId)).toContain(made.id);
    });

    it("keeps the block a lost create made when it stops after finding it, and the gateway then refuses a new one", async () => {
      const { block } = await newlyPausedGroup();
      client.throwAfterCreate = true;
      await runReconcileOnce();
      client.throwAfterCreate = false;
      const [made] = blocking(MAC);
      expect(made).toBeDefined();
      await stopBefore("rulePolicy", "update", () => true);

      client.createError = refused();
      await runReconcileOnce();

      expect(blocking(MAC).map((policy) => policy.id)).toEqual([made.id]);
      expect((await policyRecords(block.id)).map((record) => record.unifiPolicyId)).toEqual([made.id]);
    });

    it("doesn't delete the block it just made when recording it fails", async () => {
      const { block } = await newlyPausedGroup();
      failOnce("rulePolicy", "create", wrote(client, "POST"));
      await runReconcileOnce();
      expect(blocking(MAC)).toHaveLength(1);
      const [made] = blocking(MAC);

      await runReconcileOnce();
      expect(blocking(MAC).map((policy) => policy.id)).toEqual([made.id]);
      expect((await policyRecords(block.id)).map((record) => record.unifiPolicyId)).toEqual([made.id]);
    });

    it("removes the policy of a create the gateway finishes only after the next pass has made another", async () => {
      await newlyPausedGroup();
      const finish = slowCreate(client);
      await runReconcileOnce();
      await runReconcileOnce();
      await finish();
      expect(blocking(MAC)).toHaveLength(2);
      await runReconcileOnce();
      expect(blocking(MAC)).toHaveLength(1);
    });
  });

  describe("changing a policy", () => {
    it("doesn't say the console changed a pause's policy when it stopped after changing it itself", async () => {
      const { group, block } = await newlyPausedGroup();
      await runReconcileOnce();
      await join(OTHER_MAC, group.id);
      client.calls.length = 0;
      await stopBefore("rulePolicy", "update", wrote(client, "PUT"));
      expect(blocking(OTHER_MAC)).toHaveLength(1);

      await leave(OTHER_MAC);
      await runReconcileOnce();

      const row = await prisma().rulePolicy.findFirstOrThrow({ where: { ruleId: block.id } });
      expect(policyMacs(client.state.policies.find((policy) => policy.id === row.unifiPolicyId)!)).toEqual([MAC]);
      expect(row.gatewayDrift).toBeNull();
      expect(row.driftSeenAt).toBeNull();
    });

    it("doesn't say the console changed a content rule's policy when it stopped after changing it itself", async () => {
      const { rule, group } = await contentRule();
      await join(OTHER_MAC, group.id);
      client.calls.length = 0;
      await stopBefore("pluginValue", "upsert", wrote(client, "PUT"));

      await leave(OTHER_MAC);
      await runReconcileOnce();

      const row = await prisma().pluginValue.findFirstOrThrow({ where: { key: { startsWith: `policy:rule:${rule.id}:` } } });
      const value = row.value as { externalId: string; drift: unknown; driftSeenAt: string | null };
      expect(policyMacs(client.state.policies.find((policy) => policy.id === value.externalId)!)).toEqual([MAC]);
      expect(value.drift).toBeNull();
      expect(value.driftSeenAt).toBeNull();
    });
  });

  describe("a rule deleted while the pass waits for the gateway", () => {
    /** Deletes `ruleId` as a request does, while the pass waits for the answer to its first `method`. */
    function deleteDuring(method: "createPolicy" | "updatePolicy", ruleId: string) {
      const real = client[method].bind(client) as (...args: unknown[]) => Promise<never>;
      vi.spyOn(client, method).mockImplementationOnce(async (...args: unknown[]) => {
        const answer = await real(...args);
        await deleteRule(ruleId);
        return answer;
      });
    }

    async function expectCleanPass() {
      const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
      expect(household.connectionStatus).not.toBe("error");
      expect((await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } })).status).toBe(ChangeStatus.applied);
    }

    async function alwaysRule(groupId: string, name: string) {
      return prisma().rule.create({ data: { name, kind: RuleKind.internet, mode: RuleMode.always, groups: { create: [{ groupId }] } } });
    }

    it("finishes the pass and leaves no policy behind when the rule's policy was being made", async () => {
      await runReconcileOnce();
      const group = await createFamilyGroup();
      await prisma().rule.deleteMany({ where: { groups: { some: { groupId: group.id } } } });
      await join(MAC, group.id);
      await runReconcileOnce();
      const rule = await alwaysRule(group.id, "No internet");
      deleteDuring("createPolicy", rule.id);
      await runReconcileOnce();
      await expectCleanPass();
      await runReconcileOnce();
      expect(blocking(MAC)).toHaveLength(0);
    });

    it("finishes the pass and leaves no policy behind when the rule's policy was being changed", async () => {
      const { group } = await newlyPausedGroup();
      await prisma().rule.deleteMany({ where: { systemGroupId: group.id } });
      const rule = await alwaysRule(group.id, "No internet");
      await runReconcileOnce();
      await prisma().rule.update({ where: { id: rule.id }, data: { name: "Still no internet" } });
      deleteDuring("updatePolicy", rule.id);
      await runReconcileOnce();
      await expectCleanPass();
      await runReconcileOnce();
      expect(blocking(MAC)).toHaveLength(0);
    });
  });

  it("finishes the pass when a deleted group's policy records go just before its rules", async () => {
    const { group, block } = await newlyPausedGroup();
    await runReconcileOnce();
    await join(OTHER_MAC, group.id);
    const real = client.updatePolicy.bind(client);
    vi.spyOn(client, "updatePolicy").mockImplementationOnce(async (...args) => {
      const answer = await real(...args);
      // What `deleteGroup` does first: the records go in a statement of their own.
      await prisma().rulePolicy.deleteMany({ where: { ruleId: block.id } });
      return answer;
    });
    await runReconcileOnce();
    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(household.connectionStatus).not.toBe("error");
    await deleteGroup(group.id);
    await runReconcileOnce();
    expect(blocking(MAC)).toHaveLength(0);
    expect((await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } })).status).toBe(ChangeStatus.applied);
  });

  /** A synced household whose first device's group has a category rule, live on the gateway unless `sync` is false. */
  async function contentRule({ sync = true, values = categories(4) }: { sync?: boolean; values?: ReturnType<typeof categories> } = {}) {
    await runReconcileOnce();
    const group = await createFamilyGroup();
    await prisma().rule.deleteMany({ where: { groups: { some: { groupId: group.id } } } });
    await join(MAC, group.id);
    // The device leaves quarantine first, so what follows writes only for the rule.
    await runReconcileOnce();
    const rule = await seedContentRule({ name: "Video", groups: { create: [{ groupId: group.id }] }, filterValues: values });
    if (sync) await runReconcileOnce();
    client.calls.length = 0;
    return { group, rule };
  }

  const contentPolicies = () => ours(client, before).filter((policy) => policy.destination.trafficFilter);

  describe("a content rule's policies", () => {
    it("leaves no policy behind when recording the one it just made fails", async () => {
      const { rule } = await contentRule({ sync: false });
      failOnce("pluginValue", "upsert", wrote(client, "POST"));
      await runReconcileOnce();
      await runReconcileOnce();
      expect(contentPolicies()).toHaveLength(1);
      await prisma().rule.delete({ where: { id: rule.id } });
      await runReconcileOnce();
      expect(contentPolicies()).toHaveLength(0);
    });

    it("leaves no policy behind when the gateway finishes a create only after the next pass has made another", async () => {
      const { rule } = await contentRule({ sync: false });
      const finish = slowCreate(client);
      await runReconcileOnce();
      await runReconcileOnce();
      await finish();
      expect(contentPolicies()).toHaveLength(2);
      await runReconcileOnce();
      expect(contentPolicies()).toHaveLength(1);
      await prisma().rule.delete({ where: { id: rule.id } });
      await runReconcileOnce();
      expect(contentPolicies()).toHaveLength(0);
    });

    it("leaves no content filter behind when the gateway finishes a create only after the next pass has made another", async () => {
      const filters = () => client.state.contentFilters.length;
      const existing = filters();
      const { rule } = await contentRule({ sync: false, values: { FAMILY: true } });
      const real = client.createContentFilter.bind(client);
      let finish!: () => Promise<unknown>;
      vi.spyOn(client, "createContentFilter").mockImplementationOnce(async (siteId, body) => {
        finish = () => real(siteId, body);
        throw new Error("timed out");
      });
      await runReconcileOnce();
      await runReconcileOnce();
      await finish();
      expect(filters()).toBe(existing + 2);
      await runReconcileOnce();
      expect(filters()).toBe(existing + 1);
      await prisma().rule.delete({ where: { id: rule.id } });
      await runReconcileOnce();
      expect(filters()).toBe(existing);
    });

    it("removes the policy of a create the gateway finishes only after the rule is deleted", async () => {
      const { rule } = await contentRule({ sync: false });
      const finish = slowCreate(client);
      await runReconcileOnce();
      await prisma().rule.delete({ where: { id: rule.id } });
      await runReconcileOnce();
      await finish();
      await runReconcileOnce();
      expect(contentPolicies()).toHaveLength(0);
    });

    it("removes a lost create's policy in one clean pass once its rule is deleted", async () => {
      const { rule } = await contentRule({ sync: false });
      client.throwAfterCreate = true;
      await runReconcileOnce();
      client.throwAfterCreate = false;
      expect(contentPolicies()).toHaveLength(1);
      await prisma().rule.delete({ where: { id: rule.id } });
      await runReconcileOnce();
      expect(contentPolicies()).toHaveLength(0);
      expect((await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } })).status).toBe(ChangeStatus.applied);
    });

    it("stops writing content rules once another process holds the lock", async () => {
      const { group } = await contentRule({ sync: false });
      await seedContentRule({ name: "Games", groups: { create: [{ groupId: group.id }] }, filterValues: categories(8) });
      setReconcileLockForTests({ lockMs: 400, renewMs: 50 });
      const real = client.createPolicy.bind(client);
      vi.spyOn(client, "createPolicy").mockImplementationOnce(async (siteId, body) => {
        const created = await real(siteId, body);
        await prisma().reconciliationLock.update({ where: { id: "global" }, data: { owner: "other", expiresAt: new Date(Date.now() + 60_000) } });
        await new Promise((resolve) => setTimeout(resolve, 200));
        return created;
      });
      await runReconcileOnce();
      expect(client.calls.filter((call) => call.method === "POST")).toHaveLength(1);
      expect(await prisma().syncRun.count({ where: { status: ChangeStatus.failed } })).toBe(0);
    });
  });
});

/** The next create gets no answer in time, and the gateway makes its policy only when told to finish. */
function slowCreate(client: MockUnifiClient): () => Promise<void> {
  const real = client.createPolicy.bind(client);
  let finish: (() => Promise<unknown>) | undefined;
  vi.spyOn(client, "createPolicy").mockImplementationOnce(async (siteId, body) => {
    finish = () => real(siteId, body);
    throw new Error("timed out");
  });
  return async () => {
    await finish!();
  };
}
