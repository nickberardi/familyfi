/** The quarantine and group policies that block all internet: planned, written and removed. */
import { IpVersion, PolicyOwnerScope, Prisma } from "@prisma/client";
import { QUARANTINE_RULE_ID } from "@/lib/rules";
import { prisma } from "../db";
import { policyNamesMac } from "../familyfi-computer";
import type { UnifiClient } from "../unifi/client";
import { UnifiHttpError } from "../unifi/errors";
import { policyFingerprint } from "../unifi/fingerprint";
import { changing, consoleDrift, createOwnedPolicy, deleteFromGateway, differs, driftCleared, goneFromGateway } from "../unifi/owned-policies";
import { internetBlockPolicy, toPolicyUpdate } from "../unifi/payloads";
import { planPolicies, plannedKey } from "../unifi/plan";
import { networkInScope } from "../unifi/scope";
import type { FirewallPolicy, FirewallPolicyWrite } from "../unifi/types";
import type { GatewayState } from "./gateway-state";
import type { Pass } from "./pass";

/** Makes the gateway's internet blocks match the household. Returns the groups and devices it read. */
export async function syncInternetPolicies(
  { client, household, identity, siteId, revision, now, stillHeld, failures }: Pass,
  { zones, external, scope, onGateway, gatewayCopies, adopted, fresh }: GatewayState,
  familyfiComputer: string | null,
) {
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
      inScope: networkInScope(scope, device.networkId),
    })),
    quarantineEnforced: household.quarantineEnforced && !quarantinePaused,
    familyfiMac: familyfiComputer,
  });
  const desiredKeys = new Set(desired.map((item) => item.key));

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
      await applyDesiredPolicy(client, siteId, identity, revision, planned, write, fingerprint, existing, onGateway, gatewayCopies, adopted, fresh);
    } catch (error) {
      failures.count += 1;
      failures.note(error);
      if (existing) {
        await prisma().appPolicy.update({
          where: { id: existing.id },
          data: { lastError: failures.last(), desiredFingerprint: fingerprint, desiredRevision: revision, ...driftCleared(existing, fingerprint) },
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
            lastError: failures.last(),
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
      failures.count += 1;
      failures.note(error);
      await prisma().appPolicy.update({
        where: { id: row.id },
        data: { lastError: failures.last() },
      });
    }
  }
  return { groups, devices };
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
  fresh: Set<string>,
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
    // A pass may have stopped before this write reached the gateway: only the gateway's copy says.
    const unconfirmed = existing.observedFingerprint !== fingerprint;
    if (!drift && !(unconfirmed && differs(gatewayCopies.get(unifiPolicyId), write))) {
      // Recorded once when it was last confirmed, not rewritten every pass.
      if (unconfirmed) {
        await prisma().appPolicy.update({
          where: { id: existing.id },
          data: { desiredRevision: revision, observedFingerprint: fingerprint },
        });
      }
      return;
    }
    // Changed on the console: say what changed, then put FamilyFi's version back below.
    if (drift) await prisma().appPolicy.update({ where: { id: existing.id }, data: drift });
  }
  if (unifiPolicyId && onGateway.has(unifiPolicyId)) {
    try {
      const current = await client.getPolicy(siteId, unifiPolicyId);
      if (existing) await prisma().appPolicy.update({ where: { id: existing.id }, data: changing(existing, fingerprint, revision) });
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
        await prisma().appPolicy.create({ // coverage-exempt: a policy ID always comes from an existing record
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

  const created = await createOwnedPolicy(client, siteId, identity, write, fingerprint, onGateway, adopted, fresh);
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
