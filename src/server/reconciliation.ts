import { isDeepStrictEqual } from "node:util";
import { categoryWebsites } from "./upstream/blocked-websites";
import { AssignmentState, ChangeStatus, IpVersion, PolicyOperationIntent, PolicyOwnerScope, Prisma, RuleScope, type Household } from "@prisma/client";
import { LOCK_DNS_RULE_ID, PROTECTIONS_RULE_ID, QUARANTINE_RULE_ID } from "@/lib/rules";
import { isSuspended } from "@/lib/schedule";
import { recordQuietMePhones } from "./alerts/producers";
import { closeLapsedAsks } from "./asks";
import { randomToken, sha256 } from "./crypto";
import { prisma } from "./db";
import { env, familyfiMode, unifiMockEnabled } from "./env";
import { normalizeMac } from "./mac";
import { macRegistrants } from "./mac-vendor";
import { clientForHousehold, connectionIdentity, ownershipScope } from "./unifi/connection";
import { expireDeleteConfirmations, withPolicyOwnership } from "./unifi/policy-ownership";
import { carriesWrite, reclaims, settleLostCreates } from "./unifi/lost-creates";
import { gatewayDrift } from "./unifi/drift";
import { UnifiHttpError } from "./unifi/errors";
import { policyFingerprint } from "./unifi/fingerprint";
import { mapClientsToZones, selectExternalZone } from "./unifi/mapping";
import { internetBlockPolicy, toPolicyUpdate } from "./unifi/payloads";
import { UnifiDiscovery } from "./plugins/unifi/discovery";
import { readGatewayTier } from "./unifi/content-filter-tier";
import { recordQuarantineObservation } from "./quarantine";
import { checkupAfterSync, recordDriftFindings, recordUpdateFinding } from "./checkup";
import { recordNewDevices, recordSyncOutcome } from "./alerts/producers";
import { protectionLost, recordProtection } from "./protection";
import type { HostedPlugin } from "./filters/adapters";
import { applyPluginEntries, databaseStore } from "./filters/apply";
import { openPlugin, usesUnifi } from "./filters/registry";
import { getSharedDevMockClient } from "./unifi/dev-mock";
import { MockUnifiClient } from "./unifi/mock";
import { isWriteFailure, storedCoverage } from "./policy-coverage";
import { planPolicies, plannedKey } from "./unifi/plan";
import { plannedRuleKey } from "./unifi/plan-rules";
import { queueWrites, BATCH_MS } from "./filters/queue";
import type { Capabilities } from "./filters/plugin";
import { subtractItemLifts } from "./filters/item-lifts";
import { edgeSchedule, normalised, serviceReason, translateEntries } from "./filters/translate";
import { ruleParts, WORKAROUNDS_PICK } from "@/lib/filter-rules";
import { databaseOwnership, memoryOwnership, ruleContentEntries, ruleEntries, UnifiFilterPlugin, type UnifiPlannedPolicy } from "./filters/plugins/unifi/plugin";
import { lockDnsExemptionsOf, lockDnsOpenDns } from "./unifi/lock-dns";
import { lockDnsHandedOver, withProtectionsGroups, workaroundsCoverage } from "./protections";
import type { UnifiClient } from "./unifi/client";
import type { ContentPolicy, FirewallPolicy, FirewallPolicyWrite } from "./unifi/types";
import { unrefTimer } from "./unref-timer";
import { currentHouseholdId } from "./household-context";
import { familyfiMac, findFamilyfiComputer, policyNamesMac } from "./familyfi-computer";
import { syncErrorText } from "./unifi/explain";
import { compileEntries, type CompileInput } from "./entries/compile";
import { planFirewallFromEntries, planQuarantineFromEntries, type EntryTopology } from "./entries/unifi-plan";

const INTERVAL_MS = 30_000;
// The lock outlives a stalled process by this much, and a running pass renews it well before then:
// one pass of many gateway writes, each allowed 15 seconds, can last minutes.
let lockMs = 25_000;
let lockRenewMs = 8_000;
// Only the latest run is ever read; a week of sync and policy-write history is kept for diagnosis.
const SYNC_HISTORY_MS = 7 * 24 * 60 * 60 * 1000;
/** How long an unassigned device may go unseen before a pass forgets it. */
const UNASSIGNED_DEVICE_MS = 30 * 24 * 60 * 60 * 1000;
// A create whose answer was lost has had its policy listed by then if it made one; a gateway that
// keeps answering 5xx would otherwise leave a pending row every pass for a week.
const LOST_CREATE_GRACE_MS = 10 * 60 * 1000;

/**
 * One background queue per process. The route handlers and instrumentation are bundled as
 * separate copies of this module, and each copy starting its own queue let a mutation start a
 * second pump beside the timer's.
 */
const queue: { queued: boolean; pumping: boolean } = ((globalThis as { familyfiReconcileQueue?: { queued: boolean; pumping: boolean } })
  .familyfiReconcileQueue ??= { queued: false, pumping: false });
let autoReconcile = true;
let testClient: UnifiClient | undefined;
let registrantWarning = false;

/** The IEEE registrant for this pass, or the last recorded one when the registry cannot be read. */
function recordedManufacturer(mac: string, previous: string | null): string | null {
  try {
    return macRegistrants().forMac(mac);
  } catch (error) {
    if (!registrantWarning) console.warn("MAC registrant database unavailable:", error);
    registrantWarning = true;
    return previous;
  }
}

export function setReconcileClientForTests(client?: UnifiClient) {
  testClient = client;
}

/** The client a sync pass uses for this household: the test fixture when one is set, behind the same ownership guard. */
/** The mock gateway this process runs against, unguarded, for the mock content filter; null with a real gateway. */
export function mockGateway(): MockUnifiClient | null {
  const raw = testClient ?? (unifiMockEnabled() ? getSharedDevMockClient() : undefined);
  return raw instanceof MockUnifiClient ? raw : null;
}

export function syncClient(household: Household): UnifiClient {
  return testClient ? withPolicyOwnership(testClient, ownershipScope(household)) : clientForHousehold(household);
}

let capabilitiesForTests: Partial<Capabilities> | undefined;

/** Tests stand in a plugin that can't hold windows, to drive the edge passes core then runs. */
export function setPluginCapabilitiesForTests(change?: Partial<Capabilities>) {
  capabilitiesForTests = change;
}

/** When the pass asked for at the next schedule edge runs, or null when none is asked for. */
export function edgePassAt(): Date | null {
  return edgeTimer ? new Date(edgeAt) : null;
}

export function setAutoReconcileForTests(enabled: boolean) {
  autoReconcile = enabled;
}

export function setReconcileLockForTests(timing?: { lockMs: number; renewMs: number }) {
  lockMs = timing?.lockMs ?? 25_000;
  lockRenewMs = timing?.renewMs ?? 8_000;
}

export function requestReconcile() {
  if (!autoReconcile) return;
  queue.queued = true;
  void pump();
}

/** Run one locked reconciliation pass. Used by integration tests. */
export async function runReconcileOnce(): Promise<boolean> {
  const owner = `${process.pid}:${randomToken(8)}`;
  return tick(owner);
}

async function pump() {
  if (queue.pumping) return;
  queue.pumping = true;
  try {
    while (queue.queued) {
      queue.queued = false;
      const owner = `${process.pid}:${randomToken(8)}`;
      try {
        const ran = await tick(owner);
        if (!ran) {
          queue.queued = true;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      } catch {
        queue.queued = true;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } finally {
    queue.pumping = false;
    if (queue.queued) void pump();
  }
}

async function acquireLock(owner: string): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + lockMs);
  const existing = await prisma().reconciliationLock.findUnique({ where: { id: "global" } });
  if (!existing) {
    try {
      await prisma().reconciliationLock.create({ data: { id: "global", owner, expiresAt } });
      return true;
    } catch {
      return false;
    }
  }
  if (existing.owner !== owner && existing.expiresAt > now) return false;
  const updated = await prisma().reconciliationLock.updateMany({
    where: { id: "global", OR: [{ owner }, { expiresAt: { lte: now } }] },
    data: { owner, expiresAt },
  });
  return updated.count === 1;
}

/**
 * Extends the lock this owner still holds. Never takes one that lapsed: another pass may have
 * taken and released it meanwhile, and that pass's writes overlapped this one's.
 */
async function renewLock(owner: string): Promise<boolean> {
  const now = new Date();
  const renewed = await prisma().reconciliationLock.updateMany({
    where: { id: "global", owner, expiresAt: { gt: now } },
    data: { expiresAt: new Date(now.getTime() + lockMs) },
  });
  return renewed.count === 1;
}

async function releaseLock(owner: string) {
  await prisma().reconciliationLock.updateMany({
    where: { id: "global", owner },
    data: { expiresAt: new Date(0) },
  });
}

/** Another owner took the lock while this pass ran: it stops before its next gateway write. */
export class LockLostError extends Error {}

/**
 * Keeps a lock just taken for as long as its work runs, however long the gateway takes. A renewal
 * that fails to reach the database is retried on the next beat; one that finds the lock no longer
 * this owner's marks it lost. `release` stops renewing and lets the lock go.
 */
function holdLock(owner: string) {
  let lost = false;
  let renewing: Promise<void> | null = null;
  const renewal = setInterval(() => {
    // One renewal at a time, so the one awaited on release is the only one left to land.
    if (renewing) return;
    renewing = renewLock(owner)
      .then((held) => {
        if (!held) lost = true;
      })
      .catch((error) => console.warn("Reconcile lock renewal failed:", error))
      .finally(() => {
        renewing = null;
      });
  }, lockRenewMs);
  unrefTimer(renewal);
  return {
    lost: () => lost,
    async release() {
      clearInterval(renewal);
      // A renewal still in flight would otherwise take the lock back after it is released.
      await renewing;
      await releaseLock(owner);
    },
  };
}

/**
 * Runs `work` holding the reconcile lock, so no pass writes to the gateway or its policy records
 * meanwhile. Waits up to `waitMs` for a running pass to finish, then gives up with `busy`.
 * `stillHeld` throws once the lock has lapsed, so the work stops before its next write.
 */
export async function withReconcileLock<T>(
  work: (stillHeld: () => void) => Promise<T>,
  options: { waitMs?: number; busy: () => Error },
): Promise<T> {
  const owner = `save:${randomToken(9)}`;
  const deadline = Date.now() + (options.waitMs ?? 60_000);
  while (!(await acquireLock(owner))) {
    if (Date.now() >= deadline) throw options.busy();
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const lock = holdLock(owner);
  try {
    return await work(() => {
      if (lock.lost()) throw new LockLostError("A sync took over before the save finished.");
    });
  } finally {
    await lock.release();
  }
}

async function tick(owner: string): Promise<boolean> {
  if (!(await acquireLock(owner))) return false;
  // Best-effort: the flag is read between gateway writes, so one already in flight still finishes.
  const lock = holdLock(owner);
  const stillHeld = () => {
    if (lock.lost()) throw new LockLostError("Another sync took over before this one finished.");
  };
  try {
  const now = new Date();
  // A group's own pause ends: its built-in block rule is switched off, and its policies go.
  await prisma().rule.updateMany({
    where: { systemGroupId: { not: null }, enabled: true, expiresAt: { not: null, lte: now } },
    data: { enabled: false, expiresAt: null, blockedByAccountId: null, blockedByName: null, pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
  });
  await prisma().rule.updateMany({
    where: { pauseActive: true, pauseUntil: { not: null, lte: now } },
    data: { pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
  });
  await prisma().ruleGroup.updateMany({
    where: { pauseActive: true, pauseUntil: { not: null, lte: now } },
    data: { pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
  });
  // An item lifted for a group goes back when its time is up.
  await prisma().ruleItemLift.deleteMany({ where: { until: { not: null, lte: now } } });
  // A child's ask nobody answered in time closes, and a child's phone gone quiet is told once.
  await closeLapsedAsks(now);
  await recordQuietMePhones(now);

  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() } });
  if (!household || household.connectionStatus === "unconfigured" || !household.unifiSiteId) return true;

  const revision = household.revision;
  // Through UniFi's cloud rather than the gateway's address: a failure to reach it is worded for that.
  const cloud = Boolean(household.unifiConsoleId);
  let missedNote: string | undefined;
  const run = await prisma().syncRun.create({
    data: { requestedRevision: revision, status: ChangeStatus.pending },
  });

  try {
    // Tests inject a fixture client; it gets the same ownership guard as the real one.
    const client = syncClient(household);
    const identity = connectionIdentity(household);
    const siteId = household.unifiSiteId;
    const scope = {
      manageAllNetworks: household.unifiManageAllNetworks,
      managedNetworkIds: household.unifiManagedNetworkIds,
    };
    // Devices and networks come through the discovery provider (issue 618).
    const discovery = new UnifiDiscovery(client, siteId, identity, scope);
    // Read alongside the rest; its failure only costs the access points' names.
    const siteDevicesRead = client.listSiteDevices(siteId).then(
      (devices) => ({ devices }),
      (error: unknown) => ({ error }),
    );
    const [zones, networks, clients, gatewayPolicies] = await Promise.all([
      client.listZones(siteId),
      discovery.networkDetails(),
      client.listClients(siteId),
      client.listPolicies(siteId),
    ]);
    // Settings reads both from here rather than asking the console on every page refresh.
    discovery.remember(networks);
    // Best effort, at most hourly: Settings and Checkup show the gateway's content-filter tier.
    await readGatewayTier(identity, client, siteId);
    await recordQuarantineObservation(gatewayPolicies);
    // What the gateway holds right now, kept current as this pass creates and deletes, so a
    // policy someone removed on the console is noticed even when nothing else changed.
    const onGateway = new Set(gatewayPolicies.map((policy) => policy.id));
    // Each policy as the gateway holds it, to notice one someone changed on the console.
    const gatewayCopies = new Map(gatewayPolicies.map((policy) => [policy.id, policy]));
    // No leftover removal runs while this pass holds the lock, so a confirmation one left behind
    // stands for nothing: this pass can never delete a policy on its strength.
    await expireDeleteConfirmations();
    // Before planning, so a policy a lost create made is claimed and the orphan sweep removes it.
    // Policies lost creates made: one this pass would create again is taken back instead.
    // Content-filter policies are read only while FamilyFi has one on record or a create in flight.
    // Or while a filter rule asks for content picks or allowed websites, which only a content policy holds.
    const contentPolicies = (await contentOnRecord(identity, siteId)) || (await contentWanted()) ? await client.listContentPolicies(siteId) : undefined;
    for (const policy of contentPolicies ?? []) onGateway.add(policy._id);
    const adoptedContent: ContentPolicy[] = [];
    const adopted = await settleLostCreates({ connectionIdentity: identity, siteId }, gatewayPolicies, {
      abandonBefore: new Date(now.getTime() - LOST_CREATE_GRACE_MS),
      contentPolicies,
      adoptedContent,
    });
    const [siteDevices, networkClientIds] = await Promise.all([siteDevicesRead, discovery.networkClientIds(networks)]);
    let accessPoints: Map<string, string> | null = null;
    if ("devices" in siteDevices) accessPoints = new Map(siteDevices.devices.map((device) => [device.id, device.name]));
    // Presence remains useful if UniFi cannot name the access points on this pass.
    else console.warn("UniFi access point lookup failed:", siteDevices.error);
    const mappings = mapClientsToZones({ clients, networks, zones, networkClientIds });
    const mappingByMac = new Map(
      mappings.filter((item) => item.macAddress).map((item) => [item.macAddress, item]),
    );
    const external = selectExternalZone(zones);
    if (!external) throw new Error("No External/WAN firewall zone was found.");

    // One read for every listed client, and writes only for what changed: a pass over hundreds of
    // clients used to be two round trips and a full row rewrite for each.
    const observedMacs = new Set<string>();
    const listed = new Map<string, (typeof clients)[number]>();
    for (const clientRow of clients) {
      if (!clientRow.macAddress) continue;
      const mac = normalizeMac(clientRow.macAddress);
      observedMacs.add(mac);
      listed.set(mac, clientRow);
    }
    const known = new Map(
      (await prisma().device.findMany({ where: { mac: { in: [...listed.keys()] } } })).map((device) => [device.mac, device]),
    );
    const seenMacs: string[] = [];
    const discovered: { hostname: string | null }[] = [];
    for (const [mac, clientRow] of listed) {
      const mapped = mappingByMac.get(mac);
      const existing = known.get(mac);
      const seenOnManagedNetwork = discovery.inScope(mapped?.networkId ?? null);
      if (!existing && !seenOnManagedNetwork) continue;
      const connectionType = ["WIRED", "WIRELESS", "VPN", "TELEPORT"].includes(clientRow.type)
        ? clientRow.type.toLowerCase()
        : null;
      const connectedAt = clientRow.connectedAt && !Number.isNaN(Date.parse(clientRow.connectedAt))
        ? new Date(clientRow.connectedAt)
        : null;
      const accessPointName = connectionType === "wireless" && clientRow.uplinkDeviceId
        ? accessPoints === null
          ? existing?.accessPointName ?? null
          : accessPoints.get(clientRow.uplinkDeviceId) ?? null
        : null;
      const observed = {
        hostname: clientRow.name,
        ip: clientRow.ipAddress,
        networkId: mapped?.networkId ?? existing?.networkId ?? null,
        zoneId: mapped?.sourceZoneId ?? existing?.zoneId ?? null,
        connectedAt,
        connectionType,
        accessPointName,
        manufacturer: recordedManufacturer(mac, existing?.manufacturer ?? null),
      };
      // Upserted and updated by MAC, so a device deleted or imported since the read above
      // neither fails the pass nor is written twice.
      if (!existing) {
        await prisma().device.upsert({
          where: { mac },
          create: {
            mac,
            ...observed,
            assignment: AssignmentState.quarantined,
            lastSeenAt: now,
            presenceOnline: true,
            presenceCheckedAt: now,
          },
          update: { ...observed, lastSeenAt: now, presenceOnline: true, presenceCheckedAt: now },
        });
        discovered.push({ hostname: clientRow.name || null });
        continue;
      }
      seenMacs.push(mac);
      // A field the gateway left out (undefined) keeps what is stored, as Prisma reads it.
      const changed = Object.entries(observed).filter(
        ([field, value]) => value !== undefined && !isDeepStrictEqual(value, existing[field as keyof typeof observed]),
      );
      if (changed.length) await prisma().device.updateMany({ where: { mac }, data: Object.fromEntries(changed) });
    }
    await prisma().device.updateMany({
      where: { mac: { in: seenMacs } },
      data: { lastSeenAt: now, presenceOnline: true, presenceCheckedAt: now },
    });
    // Only devices going offline now: one already offline stays as it was, and the household's
    // presenceCheckedAt below says it was checked.
    await prisma().device.updateMany({
      where: { mac: { notIn: [...observedMacs] }, OR: [{ presenceOnline: true }, { presenceOnline: null }] },
      data: {
        presenceOnline: false,
        presenceCheckedAt: now,
        connectedAt: null,
        connectionType: null,
        accessPointName: null,
      },
    });
    await prisma().household.update({ where: { id: currentHouseholdId() }, data: { presenceCheckedAt: now } });
    // Phones hear about new devices, except on the household's first pass, when every device is new.
    await recordNewDevices(discovered, { firstPass: !household.presenceCheckedAt, now });
    // The computer FamilyFi runs on, found now that this pass has seen the network's devices.
    await findFamilyfiComputer();
    const familyfiComputer = await familyfiMac();
    // An unassigned device unseen for a month is forgotten, so rotating private addresses do not grow
    // the list forever; one that comes back is discovered again. A device in a group stays.
    const forgetBefore = new Date(now.getTime() - UNASSIGNED_DEVICE_MS);
    await prisma().device.deleteMany({
      where: {
        assignment: AssignmentState.quarantined,
        mac: { notIn: [...observedMacs, ...(familyfiComputer ? [familyfiComputer] : [])] },
        OR: [{ lastSeenAt: { lt: forgetBefore } }, { lastSeenAt: null, createdAt: { lt: forgetBefore } }],
      },
    });

    const [groups, devices, appPolicies, quarantinePauses] = await Promise.all([
      prisma().group.findMany(),
      prisma().device.findMany(),
      prisma().appPolicy.findMany({ where: { connectionIdentity: identity, siteId } }),
      // A pause on the built-in quarantine rule disables its policies, which keep their devices.
      prisma().rule.count({
        where: { id: QUARANTINE_RULE_ID, pauseActive: true, OR: [{ pauseUntil: null }, { pauseUntil: { gt: now } }] },
      }),
    ]);
    const quarantinePaused = quarantinePauses > 0;
    const { policies: desired, retainOwners } = planPolicies({
      installId: household.id,
      destinationZoneId: external.id,
      zoneNames: Object.fromEntries(zones.map((zone) => [zone.id, zone.name])),
      groups,
      devices: devices.map((device) => ({
        ...device,
        inScope: discovery.inScope(device.networkId),
      })),
      quarantineEnforced: household.quarantineEnforced && !quarantinePaused,
      familyfiMac: familyfiComputer,
    });
    const desiredKeys = new Set(desired.map((item) => item.key));

    let failed = 0;
    // Each failure's raw text, kept on its policy for diagnosis; the run reports the first in plain words.
    const errors: string[] = [];
    let firstFailure: unknown;
    const noteFailure = (error: unknown) => {
      if (errors.length === 0) firstFailure = error;
      errors.push(error instanceof Error ? error.message : String(error));
    };

    for (const planned of desired) {
      stillHeld();
      const write = internetBlockPolicy({
        name: planned.name,
        sourceZoneId: planned.zoneId,
        destinationZoneId: planned.destinationZoneId,
        macAddresses: planned.macAddresses,
        enabled: planned.enabled,
      });
      const fingerprint = policyFingerprint(write);
      const existing = appPolicies.find(
        (row) =>
          plannedKey(row.ownerScope, row.groupId, row.zoneId) === planned.key && row.connectionIdentity === identity,
      );
      try {
        await applyDesiredPolicy(client, siteId, identity, revision, planned, write, fingerprint, existing, onGateway, gatewayCopies, adopted);
      } catch (error) {
        failed += 1;
        noteFailure(error);
        if (existing) {
          await prisma().appPolicy.update({
            where: { id: existing.id },
            data: { lastError: errors[errors.length - 1], desiredFingerprint: fingerprint, desiredRevision: revision, ...driftCleared(existing, fingerprint) },
          });
        } else {
          await prisma().appPolicy.create({
            data: {
              connectionIdentity: identity,
              siteId,
              ownerScope: planned.ownerScope === "group" ? PolicyOwnerScope.group : PolicyOwnerScope.quarantine,
              groupId: planned.groupId,
              zoneId: planned.zoneId,
              ipVersion: IpVersion.dual,
              desiredFingerprint: fingerprint,
              desiredRevision: revision,
              lastError: errors[errors.length - 1],
            },
          });
        }
      }
    }

    for (const row of appPolicies) {
      stillHeld();
      const key = plannedKey(row.ownerScope, row.groupId, row.zoneId);
      if (desiredKeys.has(key)) continue;
      const owner = row.ownerScope === PolicyOwnerScope.quarantine ? "quarantine" : `group:${row.groupId}`;
      // Kept while its devices are out of view, unless the console already removed it.
      // Never one that still names the computer FamilyFi runs on.
      if (retainOwners.has(owner) && !goneFromGateway(row.unifiPolicyId, onGateway) && !policyNamesMac(gatewayCopies.get(row.unifiPolicyId ?? ""), familyfiComputer)) continue;
      if (!row.unifiPolicyId) {
        await prisma().appPolicy.delete({ where: { id: row.id } });
        continue;
      }
      try {
        await deleteFromGateway(client, siteId, row.unifiPolicyId, onGateway);
        await prisma().appPolicy.delete({ where: { id: row.id } });
      } catch (error) {
        failed += 1;
        noteFailure(error);
        await prisma().appPolicy.update({
          where: { id: row.id },
          data: { lastError: errors[errors.length - 1] },
        });
      }
    }

    // The built-in quarantine rule is enforced by the quarantine policies above, never its own.
    const rules = await prisma().rule.findMany({ where: { id: { not: QUARANTINE_RULE_ID } }, include: { groups: true, windows: true } });
    const rulePolicies = await prisma().rulePolicy.findMany({
      where: { connectionIdentity: identity, siteId },
    });
    // Household protections naming no group covers every group.
    const coveredRules = withProtectionsGroups(
      rules.map((rule) => ({ ...rule, groupIds: rule.groups.map((link) => link.groupId) })),
      groups.map((group) => group.id),
    );
    // Block workarounds (and Lock DNS, until protections takes it over) leaves the household's own
    // DNS alone: the resolvers of the household and of the groups it covers (on whole networks, the
    // groups with a device on them), looked up only while it covers something. When that cannot be
    // worked out this pass, its policies stay as they are.
    const workaroundRules = rules.filter((rule) => rule.id === LOCK_DNS_RULE_ID || rule.id === PROTECTIONS_RULE_ID);
    const { groupIds: lockDnsGroups, covers: lockDnsCovers } = workaroundsCoverage(coveredRules, devices);
    const lockDnsOpen = lockDnsCovers
      ? await lockDnsOpenDns({
          networks: networks.filter((network) => discovery.inScope(network.id)),
          resolvers: [
            { source: "household", name: null, url: household.dohUrl },
            ...groups.filter((group) => lockDnsGroups.has(group.id)).map((group) => ({ source: "group" as const, name: group.name, url: group.dohOverrideUrl })),
          ],
        })
      : [];
    const lockDnsExempt = lockDnsOpen && (lockDnsOpen.length ? lockDnsExemptionsOf(lockDnsOpen) : undefined);
    // Its page shows what it left open; a pass that could not tell keeps the last answer.
    // Compared as values: JSONB keeps an object's keys in its own order.
    for (const rule of workaroundRules) {
      if (lockDnsOpen && !isDeepStrictEqual(rule.openDns, lockDnsOpen)) await prisma().rule.update({ where: { id: rule.id }, data: { openDns: lockDnsOpen } });
    }
    // Rules are enforced through the UniFi plugin: it plans one object per rule per group, and
    // creates, updates and removes them. `RulePolicy` is its record of what it owns.
    const plugin = new UnifiFilterPlugin({
      client,
      siteId,
      timezone: household.timezone,
      ownership: databaseOwnership({ connectionIdentity: identity, siteId }),
      hosts: gatewayHosts(household),
      tier: household.contentFilterTier,
      topology: {
        destinationZoneId: external.id,
        zoneNames: Object.fromEntries(zones.map((zone) => [zone.id, zone.name])),
        groups: groups.map((group) => ({ id: group.id, kind: group.kind })),
        devices: devices.map((device) => ({ ...device, inScope: discovery.inScope(device.networkId) })),
        networks: networks.map((network) => ({ id: network.id, name: network.name, zoneId: network.zoneId ?? null })),
        networkScope: scope,
        lockDnsExemptions: lockDnsExempt ?? undefined,
        familyfiMac: familyfiComputer,
        categoryWebsites: await categoryWebsites(),
      },
    });
    // The household's content filter plugin when it isn't UniFi (the registry; UniFi is the default):
    // it then holds filter rules, and UniFi keeps every other rule. A plugin that can't be started
    // leaves its groups unknown and the rest of the pass runs.
    let filterPlugin: HostedPlugin | null = null;
    let filterPluginFailed = false;
    if (!usesUnifi(household)) {
      try {
        filterPlugin = await openPlugin(household, { client, siteId, timezone: household.timezone, mockGateway: mockGateway() });
      } catch (error) {
        filterPluginFailed = true;
        failed += 1;
        noteFailure(error);
      }
    }
    // Whether the filter sees each group's lookups; a group it could not look at is unknown.
    if (filterPluginFailed) await prisma().group.updateMany({ where: { protection: { not: "unknown" } }, data: { protection: "unknown" } });
    else await recordProtection(filterPlugin ?? plugin, groups, devices);
    // A filter rule's items lifted for one group are taken out of that group's part before planning.
    const itemLifts = await prisma().ruleItemLift.findMany({ where: { OR: [{ until: null }, { until: { gt: now } }] } });
    // While the household's own DNS can't be worked out, Lock DNS is left out and protections plans
    // without Block workarounds; both keep the policies they have (below).
    const savedRules = coveredRules.filter((rule) => !(rule.id === LOCK_DNS_RULE_ID && lockDnsExempt === null)).map((rule) => ({
      ...rule,
      ...(rule.id === PROTECTIONS_RULE_ID && lockDnsExempt === null ? { picks: rule.picks.filter((pick) => pick !== WORKAROUNDS_PICK) } : {}),
      paused: isSuspended({ active: rule.pauseActive, until: rule.pauseUntil }, now),
      system: rule.systemGroupId !== null,
      liftedGroupIds: rule.groups
        .filter((link) => isSuspended({ active: link.pauseActive, until: link.pauseUntil }, now))
        .map((link) => link.groupId),
    }));
    const planRules = subtractItemLifts(savedRules, itemLifts, now);
    const reasonOf = (ruleId: string) => serviceReason({ code: "sync", ruleId, changeId: `revision-${revision}` });
    // Filter rules' content picks and allowed websites go through FamilyFi's translation table and
    // `requires`, against the catalog the gateway offers now.
    const contentEntries = ruleContentEntries(planRules, plugin.options.topology!, household.timezone, reasonOf);
    // A plugin that can't hold a window has FamilyFi switch the rule at each edge: a pass at the
    // next one, and a note for any that went by with no pass (FamilyFi was down or held up). This
    // pass applies what each window calls for now.
    const capabilities = { ...(filterPlugin ?? plugin).capabilities, ...capabilitiesForTests };
    const edges = edgeSchedule(contentEntries, capabilities, now, await lastPassAt(run.id));
    if (edges.next) requestReconcileAt(edges.next, now);
    // A note, not a failure: it is the run's error only when nothing failed.
    missedNote = edges.missed.length ? missedEdgesText(edges.missed.length) : undefined;
    // Without the catalog a filter rule's content can't be planned, and planning none would remove
    // it from the gateway, so a failed read fails the pass as any other gateway read does.
    // With another plugin, filter rules' content goes to it, and UniFi plans only the rest: every
    // other rule, and Household protections' Block workarounds, which is the gateway's firewall.
    const unifiRules = usesUnifi(household)
      ? planRules
      : planRules
          .filter((rule) => rule.kind !== "filter" || rule.id === PROTECTIONS_RULE_ID)
          .map((rule) => (rule.id === PROTECTIONS_RULE_ID ? { ...rule, picks: rule.picks.filter((pick) => pick === WORKAROUNDS_PICK), sitesDeny: [], sitesAllow: [] } : rule));
    if (filterPlugin) {
      try {
        const applied = await applyPluginEntries(filterPlugin, contentEntries, databaseStore(filterPlugin.id), now, reasonOf("sync"));
        if (applied.refused.length) errors.push(...applied.refused.map((refusal) => refusal.text));
      } catch (error) {
        failed += 1;
        noteFailure(error);
        // A plugin that crashed or hung mid-pass can't vouch for any group (C17).
        await prisma().group.updateMany({ where: { protection: { not: "unknown" } }, data: { protection: "unknown" } });
      } finally {
        filterPlugin.close();
      }
    }
    const content = usesUnifi(household) && contentEntries.length ? translateEntries(contentEntries, capabilities, await plugin.catalog(), now).entries : [];
    const rulePlan = plugin.plan([...ruleEntries(unifiRules, reasonOf), ...content]);
    const { retainRuleIds, orphanRuleIds } = rulePlan;
    // Shadow mode (issue 618): the core compiler's entries, planned as UniFi objects, against this
    // pass's plan. Logged in dev and test only; nothing is enforced from them yet.
    if (usesUnifi(household) && ["dev", "test"].includes(familyfiMode())) {
      shadowCompiledEntries(
        {
          rules: savedRules,
          itemLifts,
          now,
          timezone: household.timezone,
          groups: plugin.options.topology!.groups,
          devices: plugin.options.topology!.devices,
          lockDnsExemptions: lockDnsExempt ?? undefined,
          familyfiMac: familyfiComputer,
          categoryWebsites: plugin.options.topology!.categoryWebsites,
          quarantineEnforced: household.quarantineEnforced && !quarantinePaused,
          reason: reasonOf,
        },
        plugin.options.topology!,
        rulePlan.policies.filter((planned) => planned.firewall).map((planned) => planned.key),
        desired.map((planned) => planned.key),
      );
    }
    // Lock DNS's policies go only once protections' Block workarounds are all on the gateway
    // (create, then delete): until then both rules keep theirs.
    const recorded = new Map(rulePolicies.map((row) => [plannedRuleKey(row.ruleId, row.windowKey, row.zoneId, row.groupKey), row]));
    // A pass that left Block workarounds out (the household's DNS unknown) can't tell, so it waits.
    const handedOver = lockDnsExempt !== null && lockDnsHandedOver({
      lockDns: rules.find((rule) => rule.id === LOCK_DNS_RULE_ID),
      protections: rules.find((rule) => rule.id === PROTECTIONS_RULE_ID),
      planned: rulePlan.policies.filter((planned) => planned.record.ruleId === PROTECTIONS_RULE_ID && planned.firewall?.lockDns).map((planned) => planned.key),
      recorded,
      onGateway,
    });
    const desiredRules = handedOver ? rulePlan.policies.filter((planned) => planned.record.ruleId !== LOCK_DNS_RULE_ID) : rulePlan.policies;
    if (handedOver) retainRuleIds.delete(LOCK_DNS_RULE_ID);
    if (lockDnsExempt === null) {
      if (!handedOver) retainRuleIds.add(LOCK_DNS_RULE_ID);
      retainRuleIds.add(PROTECTIONS_RULE_ID);
      // Not applied: the pass is partial, and the next one tries again.
      failed += 1;
      errors.push("Block workarounds kept as it was: a network's DNS settings could not be read.");
    }
    const desiredRuleKeys = new Set(desiredRules.map((item) => item.key));
    const ruleRowKey = (row: (typeof rulePolicies)[number]) => plannedRuleKey(row.ruleId, row.windowKey, row.zoneId, row.groupKey);

    // Each planned object with what it should be, and whether the gateway needs a write for it.
    const ruleWrites = desiredRules.map((planned) => {
      // A content policy is compared whole, as normalised values: the gateway hands lists back in its own order.
      const fingerprint = planned.firewall ? policyFingerprint(planned.body as unknown as FirewallPolicyWrite) : sha256(JSON.stringify(normalised(planned.body)));
      const existing = rulePolicies.find((row) => ruleRowKey(row) === planned.key && row.connectionIdentity === identity);
      return { planned, fingerprint, existing, write: needsWrite(planned, fingerprint, existing, onGateway, gatewayCopies) };
    });
    // Writes go in the queue's order: lifts first, within the plugin's writes a minute. Any past
    // the minute wait for the next pass, which this one asks for.
    const queued = queueWrites(
      ruleWrites.filter((item) => item.write).map((item) => ({ objectKey: item.planned.key, lift: !(item.planned.body as { enabled?: boolean }).enabled, requestedAt: now, payload: item })),
      plugin.capabilities.writes.perMinute,
      now,
    );
    // Only the writes due in this batch go now; any the queue put in a later minute wait for the
    // next pass, a minute on, so the writes never pass the plugin's limit a minute.
    const dueBy = now.getTime() + BATCH_MS;
    const held = queued.filter((item) => item.sendAt.getTime() > dueBy);
    const deferred = held.length;
    // A rule with a write held for the next pass, or one that failed, keeps its old objects until
    // its replacements are on the gateway: create first, then delete.
    const heldRules = new Set(held.map((item) => item.payload.planned.record.ruleId));
    const order = [...ruleWrites.filter((item) => !item.write), ...queued.filter((item) => item.sendAt.getTime() <= dueBy).map((item) => item.payload)];

    for (const { planned, fingerprint, existing } of order) {
      stillHeld();
      try {
        await applyDesiredRulePolicy(plugin, identity, siteId, revision, planned, fingerprint, existing, onGateway, gatewayCopies, adopted, adoptedContent);
      } catch (error) {
        failed += 1;
        noteFailure(error);
        heldRules.add(planned.record.ruleId);
        if (existing) {
          await prisma().rulePolicy.update({
            where: { id: existing.id },
            data: { lastError: errors[errors.length - 1], desiredFingerprint: fingerprint, desiredRevision: revision, ...driftCleared(existing, fingerprint) },
          });
        } else {
          await prisma().rulePolicy.create({
            data: {
              ...planned.record,
              connectionIdentity: identity,
              siteId,
              ipVersion: IpVersion.dual,
              desiredFingerprint: fingerprint,
              desiredRevision: revision,
              lastError: errors[errors.length - 1],
            },
          });
        }
      }
    }
    if (deferred) requestReconcileSoon();

    for (const row of rulePolicies) {
      stillHeld();
      const key = ruleRowKey(row);
      if (desiredRuleKeys.has(key)) continue;
      if (heldRules.has(row.ruleId) && !goneFromGateway(row.unifiPolicyId, onGateway)) continue;
      if (retainRuleIds.has(row.ruleId) && !goneFromGateway(row.unifiPolicyId, onGateway) && !policyNamesMac(gatewayCopies.get(row.unifiPolicyId ?? ""), familyfiComputer)) continue;
      // A content object while its list could not be read this pass waits for one that can.
      if (row.objectKind === "content" && !contentPolicies) continue;
      if (!row.unifiPolicyId) {
        await prisma().rulePolicy.delete({ where: { id: row.id } });
        continue;
      }
      try {
        // D3: only delete the recorded unifiPolicyId — never adopt by name prefix.
        if (onGateway.has(row.unifiPolicyId)) await plugin.remove(row.unifiPolicyId, serviceReason({ code: "sync", ruleId: row.ruleId, changeId: `revision-${revision}` }), row.objectKind);
        onGateway.delete(row.unifiPolicyId);
        await prisma().rulePolicy.deleteMany({ where: { id: row.id } });
      } catch (error) {
        failed += 1;
        noteFailure(error);
        await prisma().rulePolicy.update({
          where: { id: row.id },
          data: { lastError: errors[errors.length - 1] },
        });
      }
    }

    // Sync cleanup: network rules with no remaining managed network ids leave no silent orphans, and
    // the Lock DNS rule goes once protections has taken over and its last policy is gone.
    if (handedOver) orphanRuleIds.add(LOCK_DNS_RULE_ID);
    for (const orphanId of orphanRuleIds) {
      const remaining = await prisma().rulePolicy.count({ where: { ruleId: orphanId } });
      if (remaining === 0) {
        await prisma().rule.delete({ where: { id: orphanId } }).catch(() => undefined);
      }
    }

    const orphanErrors = await removeOrphanedPolicies(client, plugin, siteId, identity, onGateway, Boolean(contentPolicies), stillHeld);
    failed += orphanErrors.length;
    for (const error of orphanErrors) noteFailure(error);

    const { issues } = await storedCoverage({
      now,
      deviceInScope: (networkId) => discovery.inScope(networkId),
      policyScope: { connectionIdentity: identity, siteId },
    });
    for (const issue of issues.filter(isWriteFailure)) {
      failed += 1;
      errors.push(issue.message);
    }

    // What this pass found changed on the console shows before its changes settle, so a client
    // waiting on one reads the note as this pass left it. It never fails the pass.
    await recordDriftFindings();
    // A newer release the hourly update check found reaches Checkup, and the phones that take
    // `update.ready`, without waiting for someone to open Checkup.
    await recordUpdateFinding().catch((error) => console.warn("The newer-release note could not be recorded:", error));

    // Writes held for the next pass are not on the gateway yet: the changes stay pending until a
    // pass sends them, and this run says it is partial.
    const status = failed === 0 && deferred === 0 ? ChangeStatus.applied : ChangeStatus.partial;
    const runError = errors.length === 0 ? (deferred ? `${deferred} gateway writes wait for the next pass, within the gateway's limit a minute.` : undefined) : firstFailure !== undefined ? syncErrorText(firstFailure, cloud) : errors[0];
    // A missed schedule edge is a note on the run beside any failure, never one itself.
    const runNote = [runError, missedNote].filter(Boolean).join(" ") || undefined;
    // The pass that took over settles the pending changes against what it wrote.
    stillHeld();
    await prisma().syncRun.update({
      where: { id: run.id },
      data: {
        status,
        appliedRevision: revision,
        finishedAt: new Date(),
        error: runNote,
      },
    });
    // The pass reached the gateway, so an error left by an earlier failed pass no longer holds.
    await prisma().household.updateMany({
      where: { id: currentHouseholdId(), connectionStatus: "error" },
      data: { connectionStatus: "connected", connectionError: null },
    });
    if (!deferred) await prisma().changeResult.updateMany({
      where: { status: ChangeStatus.pending, requestedRevision: { lte: revision } },
      data: {
        status,
        appliedRevision: revision,
        error: runError,
        syncRunId: run.id,
      },
    });
    // The checkup reads what this pass read, at most once an interval; it never fails the pass.
    stillHeld();
    await checkupAfterSync(household, client, { zones, networks, clients, networkClientIds });
    await recordSyncOutcome(true, now);
  } catch (error) {
    const message = syncErrorText(error, cloud);
    await prisma().syncRun.update({
      where: { id: run.id },
      data: { status: ChangeStatus.failed, finishedAt: new Date(), error: message },
    });
    // Not the gateway's fault, and the pass that took over settles the pending changes.
    if (error instanceof LockLostError || lock.lost()) return true;
    await prisma().household.update({
      where: { id: currentHouseholdId() },
      data: { connectionStatus: "error", connectionError: message },
    });
    // Read only: the service's own status says why, for the alert that names the unprotected groups.
    await recordSyncOutcome(false, now, await protectionLost(outagePlugin(household, household.unifiSiteId)).catch(() => undefined));
    await prisma().changeResult.updateMany({
      where: { status: ChangeStatus.pending, requestedRevision: { lte: revision } },
      data: { status: ChangeStatus.failed, error: message, syncRunId: run.id },
    });
  }
  // The pass that took over prunes; this one may no longer hold the lock.
  if (lock.lost()) return true;
  // A run every interval adds up to a million rows a year; the change results they settled keep their outcome.
  await prisma().syncRun.deleteMany({
    where: { id: { not: run.id }, startedAt: { lt: new Date(now.getTime() - SYNC_HISTORY_MS) } },
  });
  // Creates that failed or whose policy is gone prove nothing. Applied ones are the evidence the
  // ownership guard reads, and pending ones may still find their policy, so both stay.
  await prisma().policyOperation.deleteMany({
    where: { status: { in: ["failed", "removed"] }, updatedAt: { lt: new Date(now.getTime() - SYNC_HISTORY_MS) } },
  });
  return true;
  } finally {
    await lock.release();
  }
}

/**
 * Shadow mode for the core entry compiler (issue 618, PR2): the keys its entries plan to, against
 * the keys this pass planned. Any difference is logged, never acted on; a compiler that throws is
 * logged too, and the pass goes on.
 */
function shadowCompiledEntries(input: CompileInput, topology: EntryTopology, firewallKeys: string[], quarantineKeys: string[]) {
  try {
    const entries = compileEntries(input);
    const compiled = new Set([...planFirewallFromEntries(entries, topology).policies.map((policy) => policy.key), ...planQuarantineFromEntries(entries, topology).policies.map((policy) => policy.key)]);
    const today = new Set([...firewallKeys, ...quarantineKeys]);
    const missing = [...today].filter((key) => !compiled.has(key));
    const extra = [...compiled].filter((key) => !today.has(key));
    if (missing.length || extra.length) console.warn("Compiled entries plan differently from this pass (shadow mode):", { missing, extra });
  } catch (error) {
    console.warn("The entry compiler failed (shadow mode):", error);
  }
}

/**
 * What someone changed on a policy FamilyFi last confirmed as `fingerprint`, as the data to record,
 * or null when the gateway's copy still carries FamilyFi's write. A policy FamilyFi has not yet
 * confirmed, or whose last write failed, differs because of FamilyFi, not the console.
 */
function consoleDrift(
  existing: { desiredFingerprint: string; observedFingerprint: string | null; lastError: string | null; gatewayDrift: Prisma.JsonValue; driftSeenAt: Date | null },
  copy: FirewallPolicy | undefined,
  write: FirewallPolicyWrite,
  fingerprint: string,
  now = new Date(),
): { gatewayDrift: Prisma.InputJsonValue; driftSeenAt: Date } | null {
  if (!copy || existing.observedFingerprint !== fingerprint || existing.desiredFingerprint !== fingerprint || existing.lastError) return null;
  const changes = gatewayDrift(copy, write);
  if (!changes.length) return null;
  // The same change back again soon after FamilyFi wrote it back looks like the gateway itself
  // rewriting it: still write it back, but keep the note's time, so a dismissal holds.
  const repeat =
    existing.driftSeenAt !== null && now.getTime() - existing.driftSeenAt.getTime() < DRIFT_REPEAT_MS && isDeepStrictEqual(existing.gatewayDrift, JSON.parse(JSON.stringify(changes)));
  if (repeat) console.warn("A FamilyFi policy changed back the same way again soon after FamilyFi wrote it back:", changes);
  return { gatewayDrift: changes as Prisma.InputJsonValue, driftSeenAt: repeat ? existing.driftSeenAt! : now };
}

/** How soon the same console change seen again counts as the gateway's own doing, not a person's. */
const DRIFT_REPEAT_MS = 10 * 60_000;

/** FamilyFi changed the policy itself: what the console changed before no longer compares. */
function driftCleared(existing: { desiredFingerprint: string } | undefined, fingerprint: string) {
  return existing && existing.desiredFingerprint !== fingerprint ? { gatewayDrift: Prisma.DbNull, driftSeenAt: null } : {};
}

async function applyDesiredPolicy(
  client: UnifiClient,
  siteId: string,
  identity: string,
  revision: number,
  planned: { ownerScope: "group" | "quarantine"; groupId: string | null; zoneId: string; name: string },
  write: FirewallPolicyWrite,
  fingerprint: string,
  existing:
    | {
        id: string;
        unifiPolicyId: string | null;
        desiredFingerprint: string;
        observedFingerprint: string | null;
        lastError: string | null;
        gatewayDrift: Prisma.JsonValue;
        driftSeenAt: Date | null;
      }
    | undefined,
  onGateway: Set<string>,
  gatewayCopies: Map<string, FirewallPolicy>,
  adopted: FirewallPolicy[],
) {
  const scope = planned.ownerScope === "group" ? PolicyOwnerScope.group : PolicyOwnerScope.quarantine;
  const appPolicyId = existing?.id;
  const unifiPolicyId = existing?.unifiPolicyId;
  // Unchanged and still on the gateway: nothing to write. A policy removed on the console
  // falls through and is created again below.
  if (
    existing &&
    unifiPolicyId &&
    onGateway.has(unifiPolicyId) &&
    existing.desiredFingerprint === fingerprint &&
    !existing.lastError
  ) {
    const drift = consoleDrift(existing, gatewayCopies.get(unifiPolicyId), write, fingerprint);
    if (!drift) {
      // Recorded once when it was last confirmed, not rewritten every pass.
      if (existing.observedFingerprint !== fingerprint) {
        await prisma().appPolicy.update({
          where: { id: existing.id },
          data: { desiredRevision: revision, observedFingerprint: fingerprint },
        });
      }
      return;
    }
    // Changed on the console: say what changed, then put FamilyFi's version back below.
    await prisma().appPolicy.update({ where: { id: existing.id }, data: drift });
  }
  if (unifiPolicyId && onGateway.has(unifiPolicyId)) {
    try {
      const current = await client.getPolicy(siteId, unifiPolicyId);
      const updated = await client.updatePolicy(siteId, unifiPolicyId, toPolicyUpdate(current, { ...write, schedule: write.schedule ?? null }));
      const observed = {
        unifiPolicyId: updated.id,
        desiredFingerprint: fingerprint,
        desiredRevision: revision,
        observedEnabled: updated.enabled,
        observedFingerprint: fingerprint,
        lastError: null as string | null,
        ...driftCleared(existing, fingerprint),
      };
      if (appPolicyId) {
        await prisma().appPolicy.update({ where: { id: appPolicyId }, data: observed });
      } else {
        await prisma().appPolicy.create({
          data: {
            connectionIdentity: identity,
            siteId,
            ownerScope: scope,
            groupId: planned.groupId,
            zoneId: planned.zoneId,
            ipVersion: IpVersion.dual,
            ...observed,
          },
        });
      }
      return;
    } catch (error) {
      if (!(error instanceof UnifiHttpError) || error.status !== 404) throw error;
    }
  }

  const created = await createOwnedPolicy(client, siteId, identity, write, fingerprint, onGateway, adopted);
  if (appPolicyId) {
    await prisma().appPolicy.update({
      where: { id: appPolicyId },
      data: {
        unifiPolicyId: created.id,
        desiredFingerprint: fingerprint,
        desiredRevision: revision,
        observedEnabled: created.enabled,
        observedFingerprint: fingerprint,
        lastError: null,
        ...driftCleared(existing, fingerprint),
      },
    });
    return;
  }
  await prisma().appPolicy.create({
    data: {
      connectionIdentity: identity,
      siteId,
      unifiPolicyId: created.id,
      ownerScope: scope,
      groupId: planned.groupId,
      zoneId: planned.zoneId,
      ipVersion: IpVersion.dual,
      desiredFingerprint: fingerprint,
      desiredRevision: revision,
      observedEnabled: created.enabled,
      observedFingerprint: fingerprint,
    },
  });
}


type RulePolicyRow = {
  id: string;
  unifiPolicyId: string | null;
  desiredFingerprint: string;
  observedFingerprint: string | null;
  lastError: string | null;
  gatewayDrift: Prisma.JsonValue;
  driftSeenAt: Date | null;
};

/**
 * Whether a rule's object needs a write this pass: it is new, gone from the gateway, changed in
 * FamilyFi, failed last time, or changed on the console.
 */
function needsWrite(planned: UnifiPlannedPolicy, fingerprint: string, existing: RulePolicyRow | undefined, onGateway: Set<string>, gatewayCopies: Map<string, FirewallPolicy>): boolean {
  const id = existing?.unifiPolicyId;
  if (!existing || !id || !onGateway.has(id) || existing.desiredFingerprint !== fingerprint || existing.lastError) return true;
  return planned.firewall ? consoleDrift(existing, gatewayCopies.get(id), planned.body as unknown as FirewallPolicyWrite, fingerprint) !== null : false;
}

/** Brings one of a rule's objects to what the plugin planned, through the plugin, and records it. */
async function applyDesiredRulePolicy(
  plugin: UnifiFilterPlugin,
  identity: string,
  siteId: string,
  revision: number,
  planned: UnifiPlannedPolicy,
  fingerprint: string,
  existing: RulePolicyRow | undefined,
  onGateway: Set<string>,
  gatewayCopies: Map<string, FirewallPolicy>,
  adopted: FirewallPolicy[],
  adoptedContent: ContentPolicy[],
) {
  const unifiPolicyId = existing?.unifiPolicyId;
  // Unchanged and still on the gateway: nothing to write. A policy removed on the console
  // falls through and is created again below.
  if (
    existing &&
    unifiPolicyId &&
    onGateway.has(unifiPolicyId) &&
    existing.desiredFingerprint === fingerprint &&
    !existing.lastError
  ) {
    const drift = planned.firewall ? consoleDrift(existing, gatewayCopies.get(unifiPolicyId), planned.body as unknown as FirewallPolicyWrite, fingerprint) : null;
    if (!drift) {
      // Recorded once when it was last confirmed, not rewritten every pass.
      if (existing.observedFingerprint !== fingerprint) {
        await prisma().rulePolicy.update({
          where: { id: existing.id },
          data: { desiredRevision: revision, observedFingerprint: fingerprint },
        });
      }
      return;
    }
    // Changed on the console: say what changed, then put FamilyFi's version back below.
    await prisma().rulePolicy.update({ where: { id: existing.id }, data: drift });
  }
  const confirmed = (object: { id: string; body: Record<string, unknown> }) => ({
    unifiPolicyId: object.id,
    desiredFingerprint: fingerprint,
    desiredRevision: revision,
    observedEnabled: typeof object.body.enabled === "boolean" ? object.body.enabled : null,
    observedFingerprint: fingerprint,
    lastError: null as string | null,
    ...driftCleared(existing, fingerprint),
  });
  const record = async (data: ReturnType<typeof confirmed>) => {
    if (existing) await prisma().rulePolicy.update({ where: { id: existing.id }, data });
    else await prisma().rulePolicy.create({ data: { ...planned.record, connectionIdentity: identity, siteId, ipVersion: IpVersion.dual, ...data } });
  };
  if (unifiPolicyId && onGateway.has(unifiPolicyId)) {
    try {
      // D3: update only the recorded id — never search/adopt by FamilyFi name prefix.
      await record(confirmed(await plugin.update(unifiPolicyId, planned)));
      return;
    } catch (error) {
      if (!(error instanceof UnifiHttpError) || error.status !== 404) throw error;
    }
  }
  // A lost create already made this very object: record it rather than make a second, which
  // would leave the sweep deleting the one that works if this create failed.
  const reclaimed = planned.firewall
    ? adopted.findIndex((policy) => reclaims(policy, planned.body as unknown as FirewallPolicyWrite))
    : adoptedContent.findIndex((policy) => carriesWrite(policy, planned.body)); // coverage-exempt: sync plans no content objects for rules yet; the plugin's unit cases cover them
  if (reclaimed >= 0) {
    const object = planned.firewall ? adopted.splice(reclaimed, 1)[0]! : adoptedContent.splice(reclaimed, 1)[0]!;
    const { id, _id, ...body } = object as Partial<FirewallPolicy> & Partial<ContentPolicy>;
    await record(confirmed({ id: (id ?? _id)!, body }));
    return;
  }
  const created = await plugin.create(planned);
  onGateway.add(created.id);
  await record(confirmed(created));
}

/**
 * Creates a policy and records the creation, which is the evidence it is ours. A create the
 * gateway refused is marked failed, so a policy it keeps refusing leaves no open operation behind;
 * one whose answer was lost stays pending until the next pass finds its policy.
 */
async function createOwnedPolicy(
  client: UnifiClient,
  siteId: string,
  identity: string,
  write: FirewallPolicyWrite,
  fingerprint: string,
  onGateway: Set<string>,
  adopted: FirewallPolicy[],
) {
  // A lost create already made this very policy: record it rather than make a second, which
  // would leave the sweep deleting the one that works if this create failed.
  const reclaimed = adopted.findIndex((policy) => reclaims(policy, write));
  if (reclaimed >= 0) return adopted.splice(reclaimed, 1)[0];
  const operation = await prisma().policyOperation.create({
    data: {
      intent: PolicyOperationIntent.create,
      connectionIdentity: identity,
      siteId,
      payloadFingerprint: fingerprint,
      payload: write as Prisma.InputJsonValue,
      status: "pending",
    },
  });
  let created: Awaited<ReturnType<UnifiClient["createPolicy"]>>;
  try {
    created = await client.createPolicy(siteId, write);
  } catch (error) {
    // Only a refusal is known to have created nothing. A lost answer, or a 5xx a proxy may have
    // sent after the gateway committed the create, stays pending.
    if (error instanceof UnifiHttpError && error.status >= 400 && error.status < 500) {
      await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed", payload: Prisma.DbNull } });
    }
    throw error;
  }
  onGateway.add(created.id);
  await prisma().policyOperation.update({
    where: { id: operation.id },
    data: { status: "applied", unifiPolicyId: created.id, payload: Prisma.DbNull },
  });
  return created;
}

export function startReconciliation() {
  env();
  requestReconcile();
  const timer = setInterval(() => requestReconcile(), INTERVAL_MS);
  unrefTimer(timer);
}

function isNotFound(error: unknown): boolean {
  return error instanceof UnifiHttpError && error.status === 404;
}

/** A record whose policy is no longer on the gateway: there is nothing left to keep. */
function goneFromGateway(unifiPolicyId: string | null, onGateway: Set<string>): boolean {
  return Boolean(unifiPolicyId) && !onGateway.has(unifiPolicyId!);
}

/** Deletes a policy FamilyFi owns. One already gone from the gateway counts as deleted. */
async function deleteFromGateway(client: UnifiClient, siteId: string, policyId: string, onGateway: Set<string>) {
  if (onGateway.has(policyId)) {
    try {
      await client.deletePolicy(siteId, policyId);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }
  onGateway.delete(policyId);
}

/**
 * Deletes policies FamilyFi created on this console and site that no ownership record
 * points at any more. A rule, group or console change drops its records even when the
 * UniFi delete failed, which used to leave the policy enforcing on the gateway with
 * nothing to clean it up. The creation record is the evidence it is ours, never its name.
 */
async function removeOrphanedPolicies(
  client: UnifiClient,
  plugin: UnifiFilterPlugin,
  siteId: string,
  identity: string,
  onGateway: Set<string>,
  contentListed: boolean,
  stillHeld: () => void,
): Promise<unknown[]> {
  const scope = { connectionIdentity: identity, siteId };
  const [appPolicies, rulePolicies, creations] = await Promise.all([
    prisma().appPolicy.findMany({ where: scope, select: { unifiPolicyId: true } }),
    prisma().rulePolicy.findMany({ where: scope, select: { unifiPolicyId: true } }),
    prisma().policyOperation.findMany({
      where: { ...scope, intent: PolicyOperationIntent.create, status: "applied", unifiPolicyId: { not: null } },
    }),
  ]);
  const recorded = new Set([...appPolicies, ...rulePolicies].map((row) => row.unifiPolicyId));
  const errors: unknown[] = [];
  for (const creation of creations) {
    const policyId = creation.unifiPolicyId!;
    if (recorded.has(policyId)) continue;
    // A content object's list was not read this pass: it waits for one that reads it.
    if (creation.objectKind === "content" && !contentListed) continue;
    stillHeld();
    try {
      if (creation.objectKind === "content") {
        if (onGateway.has(policyId)) await plugin.remove(policyId, undefined, "content");
        onGateway.delete(policyId);
      } else {
        await deleteFromGateway(client, siteId, policyId, onGateway);
      }
      // Gone from the gateway and from the records: no longer evidence of anything.
      await prisma().policyOperation.update({ where: { id: creation.id }, data: { status: "removed" } });
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

/** Whether a filter rule asks for what only a content-filter policy holds. */
async function contentWanted(): Promise<boolean> {
  const rules = await prisma().rule.findMany({ where: { kind: "filter" }, select: { kind: true, picks: true, sitesAllow: true } });
  return rules.some((rule) => {
    const parts = ruleParts(rule);
    return parts.content.length > 0 || parts.allow.length > 0;
  });
}

/** Whether FamilyFi has a content-filter policy on record here, or a create of one in flight. */
async function contentOnRecord(identity: string, siteId: string): Promise<boolean> {
  const scope = { connectionIdentity: identity, siteId };
  const [rows, operations] = await Promise.all([
    prisma().rulePolicy.count({ where: { ...scope, objectKind: "content" } }),
    prisma().policyOperation.count({ where: { ...scope, objectKind: "content", status: { in: ["pending", "applied"] } } }),
  ]);
  return rows + operations > 0;
}

/** A plugin that only reports the service's status after a failed pass; null when no client can be made. */
function outagePlugin(household: Household, siteId: string): UnifiFilterPlugin | null {
  try {
    return new UnifiFilterPlugin({ client: syncClient(household), siteId, timezone: household.timezone, ownership: memoryOwnership(), hosts: gatewayHosts(household), tier: household.contentFilterTier });
  } catch {
    return null;
  }
}

/** The host the plugin reaches: the gateway's own address, or UniFi's cloud with a console ID. */
export function gatewayHosts(household: Household): string[] {
  try {
    return household.unifiBaseUrl ? [new URL(household.unifiBaseUrl).hostname] : ["api.ui.com"];
  } catch {
    return []; // coverage-exempt: the address is checked as a URL when it is saved
  }
}

/** When the last pass before this one finished, or null when there was none. */
async function lastPassAt(runId: string): Promise<Date | null> {
  const last = await prisma().syncRun.findFirst({ where: { id: { not: runId }, finishedAt: { not: null } }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true } });
  return last?.finishedAt ?? null;
}

/** The sync log's line for schedule edges no pass applied on time. */
export function missedEdgesText(count: number): string {
  return `${count === 1 ? "A schedule start or end" : `${count} schedule starts and ends`} went by while FamilyFi wasn't running; each rule now has the state its schedule calls for.`;
}

let edgeTimer: ReturnType<typeof setTimeout> | null = null;
let edgeAt = 0;

/** A pass at a window's edge, for a plugin that can't hold windows: one timer, for the soonest edge asked for. */
export function requestReconcileAt(at: Date, now: Date = new Date()) {
  if (edgeTimer && edgeAt <= at.getTime() && edgeAt > now.getTime()) return;
  if (edgeTimer) clearTimeout(edgeTimer);
  edgeAt = at.getTime();
  edgeTimer = setTimeout(() => {
    edgeTimer = null;
    requestReconcile();
  }, Math.max(0, at.getTime() - now.getTime()));
  unrefTimer(edgeTimer);
}

let soon: ReturnType<typeof setTimeout> | null = null;

/** A pass that left writes for the next minute asks for that pass, once however many passes leave some. */
function requestReconcileSoon() {
  if (soon) return;
  soon = setTimeout(() => {
    soon = null;
    requestReconcile();
  }, 60_000);
  unrefTimer(soon);
}
