import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignmentState, ChangeStatus, IpVersion, PolicyOwnerScope, RuleKind, RuleLiftKind, RuleMode, RuleScope } from "@prisma/client";
import { LOCK_DNS_RULE_ID, QUARANTINE_RULE_ID } from "@/lib/rules";
import { prisma } from "@/server/db";
import { runReconcileOnce, setAutoReconcileForTests, setReconcileClientForTests, setReconcileLockForTests, startReconciliation, withReconcileLock } from "@/server/reconciliation";
import { UnifiHttpError } from "@/server/unifi/errors";
import { setLockDnsResolverForTests } from "@/server/unifi/lock-dns";
import type { MockUnifiClient } from "@/server/unifi/mock";
import { INTERNAL_NETWORK, IOT_NETWORK, SITE_ID, configureConnectedHousehold, createFamilyGroup, policyRecords, resetDatabase, seedContentRule, seedDevice } from "../helpers/db";
import { categories } from "../helpers/filter-values";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";

const MAC = "02:00:00:00:00:01";
const WIRED = "02:00:00:00:00:02";
/** Not on the gateway: a device out of sight. Its letters tell a MAC's upper case from its lower. */
const AWAY = "02:00:00:00:ab:cd";
const HOUR = 60 * 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);

const device = (mac: string) => prisma().device.findUnique({ where: { mac } });
const writes = (client: MockUnifiClient) => client.calls.filter((call) => call.method !== "GET");
const quarantineOn = (client: MockUnifiClient) => client.state.policies.filter((policy) => policy.name.startsWith("FamilyFi Quarantine"));

function gateway() {
  const client = fixtureUnifiClient();
  setReconcileClientForTests(client);
  return client;
}

/** A group's own pause: its hidden always-on block rule. */
function pauseGroup(groupId: string) {
  return prisma().rule.create({
    data: { name: "Pause", kind: RuleKind.internet, mode: RuleMode.always, systemGroupId: groupId, groups: { create: [{ groupId }] } },
  });
}

const assign = (macs: string[], groupId: string) =>
  prisma().device.updateMany({ where: { mac: { in: macs } }, data: { groupId, assignment: AssignmentState.assigned } });

/** The bugs mutation testing planted in the sync pass that no other test caught, by what a family would meet. */
describe("a sync pass at its edges", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    setAutoReconcileForTests(false);
    setReconcileLockForTests(undefined);
    setLockDnsResolverForTests(undefined);
    vi.restoreAllMocks();
  });

  describe("the lock", () => {
    it("gives up a save that waited its time for a busy lock, without doing its work", async () => {
      await prisma().reconciliationLock.create({ data: { id: "global", owner: "other", expiresAt: new Date(Date.now() + HOUR) } });
      const work = vi.fn(async () => {});
      await expect(withReconcileLock(work, { waitMs: 300, busy: () => new Error("busy") })).rejects.toThrow("busy");
      expect(work).not.toHaveBeenCalled();
    });

    it("lets one owner in when two make the first lock at once", async () => {
      await prisma().reconciliationLock.create({ data: { id: "global", owner: "other", expiresAt: new Date(Date.now() + HOUR) } });
      // Read just before the other owner made it.
      vi.spyOn(prisma().reconciliationLock, "findUnique").mockResolvedValueOnce(null as never);
      const create = vi.spyOn(prisma().reconciliationLock, "create");
      const work = vi.fn(async () => {});
      await expect(withReconcileLock(work, { waitMs: 0, busy: () => new Error("busy") })).rejects.toThrow("busy");
      expect(create).toHaveBeenCalledTimes(1);
      expect(work).not.toHaveBeenCalled();
    });

    it("never lets go of a lock another owner has taken", async () => {
      const until = new Date(Date.now() + HOUR);
      await withReconcileLock(
        async () => {
          await prisma().reconciliationLock.update({ where: { id: "global" }, data: { owner: "other", expiresAt: until } });
        },
        { busy: () => new Error("busy") },
      );
      expect(await prisma().reconciliationLock.findUnique({ where: { id: "global" } })).toMatchObject({ owner: "other", expiresAt: until });
    });

    /** Once the pass's first `method` reaches the gateway, another owner has the lock, and the pass knows. */
    function takeOverAt(client: MockUnifiClient, method: "createPolicy" | "deletePolicy") {
      setReconcileLockForTests({ lockMs: 2_000, renewMs: 50 });
      const real = client[method].bind(client) as (...args: unknown[]) => Promise<unknown>;
      const calls = vi.fn();
      vi.spyOn(client, method).mockImplementation((async (...args: unknown[]) => {
        calls();
        const answer = await real(...args);
        await prisma().reconciliationLock.update({ where: { id: "global" }, data: { owner: "other", expiresAt: new Date(Date.now() + HOUR) } });
        await new Promise((resolve) => setTimeout(resolve, 200));
        return answer;
      }) as never);
      return calls;
    }

    it("deletes no second quarantine policy once another pass holds the lock", async () => {
      const client = gateway();
      await runReconcileOnce();
      expect(quarantineOn(client).length).toBeGreaterThan(1);
      const group = await createFamilyGroup();
      await prisma().rule.deleteMany({ where: { groups: { some: { groupId: group.id } } } });
      await prisma().device.updateMany({ data: { groupId: group.id, assignment: AssignmentState.assigned } });

      const deletes = takeOverAt(client, "deletePolicy");
      await runReconcileOnce();
      expect(deletes).toHaveBeenCalledTimes(1);
    });

    it("makes no second rule policy, and deletes none, once another pass holds the lock", async () => {
      const client = gateway();
      await runReconcileOnce();
      const group = await createFamilyGroup();
      await assign([MAC, WIRED], group.id);
      const rule = await pauseGroup(group.id);

      const creates = takeOverAt(client, "createPolicy");
      await runReconcileOnce();
      expect(creates).toHaveBeenCalledTimes(1);

      vi.restoreAllMocks();
      await prisma().reconciliationLock.updateMany({ data: { expiresAt: new Date(0) } });
      await runReconcileOnce();
      expect(await prisma().rulePolicy.count({ where: { ruleId: rule.id } })).toBeGreaterThan(1);

      await prisma().rule.updateMany({ data: { enabled: false } });
      await prisma().ruleGroup.deleteMany();
      const deletes = takeOverAt(client, "deletePolicy");
      await runReconcileOnce();
      expect(deletes).toHaveBeenCalledTimes(1);
    });
  });

  describe("what a pass leaves on record", () => {
    const runs = () => prisma().syncRun.findMany({ orderBy: { startedAt: "desc" } });
    const change = (requestedRevision: number, data: { status?: ChangeStatus; appliedRevision?: number } = {}) =>
      prisma().changeResult.create({ data: { scope: "group", requestedRevision, ...data } });
    const changeNow = (id: string) => prisma().changeResult.findUniqueOrThrow({ where: { id } });

    it("records a run when all it did was put a policy back", async () => {
      const client = gateway();
      await runReconcileOnce();
      const before = (await runs()).length;
      client.state.policies = client.state.policies.filter((policy) => policy !== quarantineOn(client)[0]);
      await runReconcileOnce();
      expect(await runs()).toHaveLength(before + 1);
    });

    it("settles the change waiting on it with a run of its own, even when it writes nothing, and only that change", async () => {
      gateway();
      await runReconcileOnce();
      const before = (await runs()).length;
      const waiting = await change(1);
      const later = await change(2);
      await runReconcileOnce();
      const [run, ...rest] = await runs();
      expect(rest).toHaveLength(before);
      expect(await changeNow(waiting.id)).toMatchObject({ status: ChangeStatus.applied, appliedRevision: 1, error: null, syncRunId: run!.id });
      // Asked for after the pass began, so the next one answers it.
      expect(await changeNow(later.id)).toMatchObject({ status: ChangeStatus.pending, syncRunId: null });

      // A change already settled asks for no run.
      await prisma().changeResult.delete({ where: { id: later.id } });
      await runReconcileOnce();
      expect(await runs()).toHaveLength(before + 1);
    });

    it("fails only the changes waiting on it when it fails", async () => {
      const client = gateway();
      const settled = await change(1, { status: ChangeStatus.applied, appliedRevision: 1 });
      const waiting = await change(1);
      const later = await change(2);
      vi.spyOn(client, "listZones").mockRejectedValueOnce(new Error("gateway restarting"));
      await runReconcileOnce();
      expect((await changeNow(settled.id)).status).toBe(ChangeStatus.applied);
      expect((await changeNow(waiting.id)).status).toBe(ChangeStatus.failed);
      expect((await changeNow(later.id)).status).toBe(ChangeStatus.pending);
    });

    it("compares with the latest run, so an older revision's run brings no new one", async () => {
      gateway();
      await runReconcileOnce();
      await prisma().household.update({ where: { id: "default" }, data: { revision: 2 } });
      await runReconcileOnce();
      const before = (await runs()).length;
      await runReconcileOnce();
      expect(await runs()).toHaveLength(before);
    });

    it("records the first pass of a household whose gateway needs nothing", async () => {
      const client = gateway();
      client.state.clients = [];
      await runReconcileOnce();
      expect(writes(client)).toEqual([]);
      expect(await runs()).toMatchObject([{ status: ChangeStatus.applied, error: null }]);
    });

    it("records the good pass after a partial one, though it writes nothing", async () => {
      const client = gateway();
      const group = await createFamilyGroup();
      await seedDevice({ mac: AWAY, groupId: group.id });
      await prisma().rule.update({ where: { id: LOCK_DNS_RULE_ID }, data: { enabled: true, groups: { create: [{ groupId: group.id }] } } });
      await runReconcileOnce();
      const read = vi.spyOn(client, "getNetwork").mockRejectedValue(new Error("gateway busy"));
      await runReconcileOnce();
      expect((await runs())[0]!.status).toBe(ChangeStatus.partial);
      read.mockRestore();
      const before = writes(client).length;
      await runReconcileOnce();
      expect(writes(client)).toHaveLength(before);
      expect((await runs())[0]).toMatchObject({ status: ChangeStatus.applied, error: null });
    });

    it("says why when the gateway refuses only a content rule", async () => {
      const client = gateway();
      await runReconcileOnce();
      const group = await createFamilyGroup();
      await assign([MAC], group.id);
      await runReconcileOnce();
      await seedContentRule({ name: "Video", groups: { create: [{ groupId: group.id }] }, filterValues: categories(4) });
      client.createError = new UnifiHttpError(400, "POST", "/policies", "no room for another policy");
      await runReconcileOnce();
      const [run] = await runs();
      expect(run!.status).toBe(ChangeStatus.partial);
      expect(run!.error).toBeTruthy();
    });
  });

  it("keeps a create open when the gateway fails with a 500, since it may have made the policy", async () => {
    const client = gateway();
    client.createError = new UnifiHttpError(500, "POST", "/policies", "internal error");
    await runReconcileOnce();
    const operations = await prisma().policyOperation.findMany();
    expect(operations.length).toBeGreaterThan(0);
    expect(operations.every((operation) => operation.status === "pending")).toBe(true);
  });

  it("notes the same console change again as new once the last one is no longer recent", async () => {
    const client = gateway();
    await runReconcileOnce();
    const { id, unifiPolicyId } = await prisma().appPolicy.findFirstOrThrow();
    const flip = async () => {
      const policy = client.state.policies.find((item) => item.id === unifiPolicyId)!;
      policy.enabled = !policy.enabled;
      await runReconcileOnce();
      return (await prisma().appPolicy.findUniqueOrThrow({ where: { id } })).driftSeenAt!;
    };
    await flip();
    const earlier = ago(HOUR);
    await prisma().appPolicy.update({ where: { id }, data: { driftSeenAt: earlier } });
    expect((await flip()).getTime()).toBeGreaterThan(earlier.getTime());
  });

  it("runs a pass each time its timer fires", async () => {
    gateway();
    const real = globalThis.setInterval;
    const scheduled: (() => void)[] = [];
    // The sync's own timer only: a pass also schedules the lock's.
    vi.spyOn(globalThis, "setInterval").mockImplementation(((handler: () => void, ms: number) => {
      if (ms === 30_000) scheduled.push(handler);
      return real(ms === 30_000 ? () => {} : handler, ms);
    }) as typeof setInterval);
    startReconciliation();
    expect(scheduled).toHaveLength(1);
    expect(await prisma().syncRun.count()).toBe(0);
    setAutoReconcileForTests(true);
    scheduled[0]!();
    await vi.waitFor(async () => {
      expect(await prisma().syncRun.count()).toBe(1);
      expect((await prisma().reconciliationLock.findUniqueOrThrow({ where: { id: "global" } })).expiresAt).toEqual(new Date(0));
    }, 10_000);
  });

  it("never clears away a content rule's policy that an older version made and recorded elsewhere", async () => {
    const client = gateway();
    await runReconcileOnce();
    const group = await createFamilyGroup();
    await assign([MAC], group.id);
    const rule = await seedContentRule({ name: "Video", groups: { create: [{ groupId: group.id }] }, filterValues: categories(4) });
    await runReconcileOnce();
    const unifiPolicyId = (await policyRecords(rule.id))[0]!.unifiPolicyId;
    // Before the filter plugin kept its own records, making this policy left a creation like any other's.
    const made = await prisma().policyOperation.findFirstOrThrow({ where: { status: "applied" } });
    await prisma().policyOperation.update({ where: { id: made.id }, data: { unifiPolicyId } });
    await runReconcileOnce();
    expect(client.state.policies.some((policy) => policy.id === unifiPolicyId)).toBe(true);
    expect(client.calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("deletes a network rule left with no managed network, though other rules still have policies", async () => {
    const client = gateway();
    await runReconcileOnce();
    const group = await createFamilyGroup();
    await assign([MAC], group.id);
    const block = await pauseGroup(group.id);
    const network = await seedContentRule({ name: "Video", scope: RuleScope.network, networkIds: [IOT_NETWORK], filterValues: categories(4) });
    await runReconcileOnce();
    expect(await policyRecords(network.id)).toHaveLength(1);
    await configureConnectedHousehold({ manageAllNetworks: false, managedNetworkIds: [INTERNAL_NETWORK] });

    // Kept, with its record, while the gateway refuses to let its policy go.
    const refused = vi.spyOn(client, "deletePolicy").mockRejectedValue(new UnifiHttpError(500, "DELETE", "/policies", "busy"));
    await runReconcileOnce();
    expect(await policyRecords(network.id)).toHaveLength(1);

    refused.mockRestore();
    await runReconcileOnce();
    expect(await prisma().rule.findUnique({ where: { id: network.id } })).toBeNull();
    expect(await prisma().rulePolicy.count({ where: { ruleId: block.id } })).toBeGreaterThan(0);
  });

  it("confirms a rule's policy the gateway already has, without writing it again", async () => {
    const client = gateway();
    await runReconcileOnce();
    const group = await createFamilyGroup();
    await assign([MAC], group.id);
    const block = await pauseGroup(group.id);
    await runReconcileOnce();
    const made = await prisma().rulePolicy.findFirstOrThrow({ where: { ruleId: block.id } });
    // The pass stopped after its write reached the gateway, before it recorded that.
    await prisma().rulePolicy.update({ where: { id: made.id }, data: { observedFingerprint: null } });

    client.calls.length = 0;
    await runReconcileOnce();
    expect(writes(client)).toEqual([]);
    expect((await prisma().rulePolicy.findUniqueOrThrow({ where: { id: made.id } })).observedFingerprint).toBe(made.desiredFingerprint);
  });

  it("leaves nothing paused on a group's block when its time runs out, so the next one blocks", async () => {
    gateway();
    await runReconcileOnce();
    const group = await createFamilyGroup();
    const block = await pauseGroup(group.id);
    await prisma().rule.update({ where: { id: block.id }, data: { expiresAt: ago(HOUR) } });
    await runReconcileOnce();
    expect(await prisma().rule.findUniqueOrThrow({ where: { id: block.id } })).toMatchObject({ enabled: false, expiresAt: null, pauseActive: false, pauseUntil: null });
  });

  describe("devices", () => {
    it("records how each kind of connection was made, and nothing for one it doesn't know", async () => {
      const client = gateway();
      const [first, second, third] = client.state.clients;
      client.state.clients = [
        { ...first!, type: "VPN" },
        { ...second!, type: "TELEPORT", connectedAt: undefined },
        { ...third!, type: "SATELLITE", connectedAt: "not a time" },
      ];
      await runReconcileOnce();
      const seen = await prisma().device.findMany({ orderBy: { mac: "asc" }, select: { connectionType: true, connectedAt: true, accessPointName: true } });
      expect(seen).toEqual([
        // Only a wireless device is on an access point, whatever the gateway says it hangs off.
        { connectionType: "vpn", connectedAt: new Date(first!.connectedAt!), accessPointName: null },
        { connectionType: "teleport", connectedAt: null, accessPointName: null },
        { connectionType: null, connectedAt: null, accessPointName: null },
      ]);
    });

    it("keeps checking a device it has never seen online apart from the ones it has", async () => {
      gateway();
      await seedDevice({ mac: AWAY });
      await prisma().device.create({ data: { mac: MAC, assignment: AssignmentState.quarantined } });
      await runReconcileOnce();
      expect(await device(AWAY)).toMatchObject({ presenceOnline: false, lastSeenAt: null });
      expect(await device(MAC)).toMatchObject({ presenceOnline: true, connectionType: "wireless" });
    });

    it("keeps an unassigned device that has stayed online for days, and one that left an hour ago", async () => {
      gateway();
      await runReconcileOnce();
      // Being online writes nothing, so the time it was last seen is when it came online.
      const { id } = (await device(MAC))!;
      await prisma().device.update({ where: { mac: MAC }, data: { lastSeenAt: ago(72 * HOUR), createdAt: ago(72 * HOUR) } });
      await seedDevice({ mac: AWAY });
      await prisma().device.update({ where: { mac: AWAY }, data: { lastSeenAt: ago(HOUR), createdAt: ago(72 * HOUR) } });

      await runReconcileOnce();
      expect((await device(MAC))?.id).toBe(id);
      expect(await device(AWAY)).not.toBeNull();
    });

    it("never forgets the computer FamilyFi runs on, however long it is unseen", async () => {
      gateway();
      await seedDevice({ mac: AWAY });
      await prisma().device.update({ where: { mac: AWAY }, data: { lastSeenAt: ago(72 * HOUR), createdAt: ago(72 * HOUR) } });
      await prisma().household.update({ where: { id: "default" }, data: { familyfiMac: AWAY, familyfiMacSource: "chosen" } });
      await runReconcileOnce();
      expect(await device(AWAY)).not.toBeNull();
    });
  });

  describe("quarantine", () => {
    beforeEach(() => prisma().household.update({ where: { id: "default" }, data: { quarantineEnforced: true } }));

    it("stops blocking while its rule is paused with no end", async () => {
      const client = gateway();
      await runReconcileOnce();
      expect(quarantineOn(client).every((policy) => policy.enabled)).toBe(true);
      await prisma().rule.update({ where: { id: QUARANTINE_RULE_ID }, data: { pauseActive: true, pauseUntil: null } });
      await runReconcileOnce();
      expect(quarantineOn(client).length).toBeGreaterThan(0);
      expect(quarantineOn(client).every((policy) => !policy.enabled)).toBe(true);
    });

    /** One unassigned device behind a quarantine policy, then out of sight with no zone. */
    async function outOfSight() {
      const client = gateway();
      client.state.clients = client.state.clients.filter((item) => item.macAddress === MAC);
      await runReconcileOnce();
      client.state.clients = [];
      await prisma().device.update({ where: { mac: MAC }, data: { zoneId: null } });
      expect(quarantineOn(client)).toHaveLength(1);
      return client;
    }

    it("keeps a device blocked while the gateway can't say where it is", async () => {
      const client = await outOfSight();
      const [before] = quarantineOn(client);
      await runReconcileOnce();
      expect(quarantineOn(client)).toEqual([before]);
      expect(before).toMatchObject({ enabled: true });
      expect(policyMacs(before!)).toEqual([MAC]);
    });

    it("drops the record when that policy was removed on the console", async () => {
      const client = await outOfSight();
      client.state.policies = client.state.policies.filter((policy) => !quarantineOn(client).includes(policy));
      await runReconcileOnce();
      expect(await prisma().appPolicy.count()).toBe(0);
    });

    it("deletes it once it names the computer FamilyFi runs on", async () => {
      const client = await outOfSight();
      await seedDevice({ mac: AWAY, zoneId: null });
      await prisma().household.update({ where: { id: "default" }, data: { familyfiMac: MAC, familyfiMacSource: "chosen" } });
      await runReconcileOnce();
      expect(quarantineOn(client)).toEqual([]);
    });

    it("drops a group's own policy from an older version meanwhile", async () => {
      await outOfSight();
      const group = await createFamilyGroup();
      const { connectionIdentity } = await prisma().appPolicy.findFirstOrThrow();
      const old = await prisma().appPolicy.create({
        data: { connectionIdentity, siteId: SITE_ID, ownerScope: PolicyOwnerScope.group, groupId: group.id, zoneId: "elsewhere", ipVersion: IpVersion.dual, desiredFingerprint: "x", desiredRevision: 1 },
      });
      await runReconcileOnce();
      expect(await prisma().appPolicy.findUnique({ where: { id: old.id } })).toBeNull();
    });

    it("leaves another connection's policy records alone", async () => {
      gateway();
      const kept = await prisma().appPolicy.create({
        data: { connectionIdentity: "another console", siteId: SITE_ID, ownerScope: PolicyOwnerScope.quarantine, zoneId: "elsewhere", ipVersion: IpVersion.dual, unifiPolicyId: "theirs", desiredFingerprint: "x", desiredRevision: 1 },
      });
      await runReconcileOnce();
      expect(await prisma().appPolicy.findUnique({ where: { id: kept.id } })).toEqual(kept);
    });
  });

  it("keeps one device's own block while it is out of view, whatever letters its address has", async () => {
    const client = gateway();
    client.state.clients = client.state.clients.map((item) => (item.macAddress === MAC ? { ...item, macAddress: AWAY } : item));
    await runReconcileOnce();
    const group = await createFamilyGroup();
    await assign([AWAY], group.id);
    const block = await pauseGroup(group.id);
    await prisma().rule.update({ where: { id: block.id }, data: { enabled: false } });
    await prisma().ruleDevice.create({ data: { ruleId: block.id, deviceId: (await device(AWAY))!.id, kind: RuleLiftKind.pause, until: new Date(Date.now() + HOUR) } });
    await runReconcileOnce();
    const own = () => client.state.policies.filter((policy) => policyMacs(policy).includes(AWAY) && policy.enabled && !policy.schedule);
    const before = own();
    expect(before).toHaveLength(1);

    const { networkId } = (await device(AWAY))!;
    await configureConnectedHousehold({ manageAllNetworks: false, managedNetworkIds: [networkId === IOT_NETWORK ? INTERNAL_NETWORK : IOT_NETWORK] });
    await runReconcileOnce();
    expect(own()).toEqual(before);
  });

  describe("Lock DNS", () => {
    const openDns = async () => (await prisma().rule.findUniqueOrThrow({ where: { id: LOCK_DNS_RULE_ID } })).openDns;
    const lockDns = (data: object) => prisma().rule.update({ where: { id: LOCK_DNS_RULE_ID }, data: { enabled: true, ...data } });

    /** Two groups with a resolver of their own, a device of each on its own network. */
    async function ownResolvers() {
      setLockDnsResolverForTests(async (host) => [host === "one.example" ? "192.0.2.101" : "192.0.2.102"]);
      const client = gateway();
      await runReconcileOnce();
      const [one, two] = [await createFamilyGroup("Betsy"), await createFamilyGroup("Abby")];
      await prisma().group.update({ where: { id: one.id }, data: { dohOverrideUrl: "https://one.example/dns-query" } });
      await prisma().group.update({ where: { id: two.id }, data: { dohOverrideUrl: "https://two.example/dns-query" } });
      await seedDevice({ mac: AWAY, groupId: one.id, networkId: INTERNAL_NETWORK });
      await seedDevice({ mac: "02:00:00:00:ab:ce", groupId: two.id, networkId: IOT_NETWORK });
      return { client, one, two };
    }
    const ONE = [{ source: "group", name: "Betsy", host: "one.example", addresses: ["192.0.2.101"] }];

    it("leaves open the resolver of a group it covers, and no other group's", async () => {
      const { one } = await ownResolvers();
      await lockDns({ groups: { create: [{ groupId: one.id }] } });
      await runReconcileOnce();
      expect(await openDns()).toEqual(ONE);
    });

    it("leaves open, on whole networks, the resolver of a group with a device there, and no other group's", async () => {
      await ownResolvers();
      await lockDns({ scope: RuleScope.network, networkIds: [INTERNAL_NETWORK] });
      await runReconcileOnce();
      expect(await openDns()).toEqual(ONE);
    });

    it("leaves open the DNS servers of managed networks only", async () => {
      const { client, one } = await ownResolvers();
      for (const network of client.state.networks) {
        network.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER", dnsServerIpAddressesOverride: [network.id === INTERNAL_NETWORK ? "9.9.9.9" : "1.1.1.1"] };
      }
      await configureConnectedHousehold({ manageAllNetworks: false, managedNetworkIds: [INTERNAL_NETWORK] });
      await lockDns({ groups: { create: [{ groupId: one.id }] } });
      await runReconcileOnce();
      expect((await openDns() as { addresses: string[] }[]).flatMap((entry) => entry.addresses)).toEqual(["9.9.9.9", "192.0.2.101"]);
    });

    it("keeps every other rule enforced while a network's DNS can't be read", async () => {
      const client = gateway();
      await runReconcileOnce();
      const group = await createFamilyGroup();
      await assign([MAC], group.id);
      const block = await pauseGroup(group.id);
      await lockDns({ groups: { create: [{ groupId: group.id }] } });
      await runReconcileOnce();
      const { unifiPolicyId } = await prisma().rulePolicy.findFirstOrThrow({ where: { ruleId: block.id } });

      vi.spyOn(client, "getNetwork").mockRejectedValue(new Error("gateway busy"));
      const before = writes(client).length;
      await runReconcileOnce();
      expect(writes(client)).toHaveLength(before);
      expect(client.state.policies.find((policy) => policy.id === unifiPolicyId)).toMatchObject({ enabled: true });
    });
  });
});
