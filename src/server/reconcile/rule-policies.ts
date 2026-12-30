/** The rules FamilyFi enforces with firewall policies of its own: internet and built-in ones. */
import { isDeepStrictEqual } from "node:util";
import { IpVersion, Prisma, RuleKind, RuleScope, type Device, type Group } from "@prisma/client";
import { say } from "@/i18n/message";
import { LOCK_DNS_RULE_ID, QUARANTINE_RULE_ID } from "@/lib/rules";
import { isSuspended } from "@/lib/schedule";
import { prisma } from "../db";
import { devicesApart } from "../device-overrides";
import { policyNamesMac } from "../familyfi-computer";
import type { UnifiClient } from "../unifi/client";
import { UnifiHttpError } from "../unifi/errors";
import { policyFingerprint } from "../unifi/fingerprint";
import { lockDnsExemptionsOf, lockDnsOpenDns } from "../unifi/lock-dns";
import { changing, consoleDrift, createOwnedPolicy, deleteFromGateway, differs, driftCleared, goneFromGateway } from "../unifi/owned-policies";
import { toPolicyUpdate } from "../unifi/payloads";
import { planRulePolicies, plannedRuleKey, rulePolicyWrite, type PlannedRulePolicy } from "../unifi/plan-rules";
import { networkInScope } from "../unifi/scope";
import type { FirewallPolicy, FirewallPolicyWrite } from "../unifi/types";
import { categoryWebsites } from "../upstream/blocked-websites";
import type { GatewayState } from "./gateway-state";
import type { Pass } from "./pass";

/** Makes the gateway's rule policies match the household. Returns what the filter rules need from it. */
export async function syncRulePolicies(
  { client, household, identity, siteId, revision, now, stillHeld, failures }: Pass,
  { zones, networks, external, scope, onGateway, gatewayCopies, adopted, fresh }: GatewayState,
  { groups, devices, familyfiComputer }: { groups: Group[]; devices: Device[]; familyfiComputer: string | null },
) {
  // The built-in quarantine rule is enforced by the quarantine policies above, never its own.
  const rules = await prisma().rule.findMany({ where: { id: { not: QUARANTINE_RULE_ID } }, include: { groups: true, windows: true, devices: true } });
  const rulePolicies = await prisma().rulePolicy.findMany({
    where: { connectionIdentity: identity, siteId },
  });
  // Lock DNS leaves the household's own DNS alone: the resolvers of the household and of the
  // groups it covers (on whole networks, the groups with a device on them), looked up only while
  // it covers something. When that cannot be worked out this pass, its policies stay as they are.
  const lockDnsRule = rules.find((rule) => rule.id === LOCK_DNS_RULE_ID);
  const lockDnsNetworks = lockDnsRule?.scope === RuleScope.network ? new Set(lockDnsRule.networkIds) : null;
  const lockDnsGroups = new Set(
    lockDnsNetworks
      ? devices.flatMap((device) => (device.groupId && device.networkId && lockDnsNetworks.has(device.networkId) ? [device.groupId] : []))
      : lockDnsRule?.groups.map((link) => link.groupId),
  );
  const lockDnsOpen = (lockDnsNetworks ? lockDnsNetworks.size : lockDnsGroups.size)
    ? await lockDnsOpenDns({
        networks: networks.filter((network) => networkInScope(scope, network.id)),
        resolvers: [
          { source: "household", name: null, url: household.dohUrl },
          ...groups.filter((group) => lockDnsGroups.has(group.id)).map((group) => ({ source: "group" as const, name: group.name, url: group.dohOverrideUrl })),
        ],
      })
    : [];
  const lockDnsExempt = lockDnsOpen && (lockDnsOpen.length ? lockDnsExemptionsOf(lockDnsOpen) : undefined);
  // Its page shows what it left open; a pass that could not tell keeps the last answer.
  // Compared as values: JSONB keeps an object's keys in its own order.
  if (lockDnsRule && lockDnsOpen && !isDeepStrictEqual(lockDnsRule.openDns, lockDnsOpen))
    await prisma().rule.update({ where: { id: LOCK_DNS_RULE_ID }, data: { openDns: lockDnsOpen } });
  const deviceById = new Map(devices.map((device) => [device.id, device]));
  const plannedRules = rules.filter((rule) => !(rule.id === LOCK_DNS_RULE_ID && lockDnsExempt === null)).map((rule) => {
    const groupIds = rule.groups.map((link) => link.groupId);
    const system = rule.systemGroupId !== null;
    return {
      ...rule,
      groupIds,
      paused: isSuspended({ active: rule.pauseActive, until: rule.pauseUntil }, now),
      system,
      liftedGroupIds: rule.groups
        .filter((link) => isSuspended({ active: link.pauseActive, until: link.pauseUntil }, now))
        .map((link) => link.groupId),
      ...devicesApart({ rows: rule.devices, groupIds, system }, deviceById, now),
    };
  });
  const websites = await categoryWebsites();
  const rulePlan = planRulePolicies({
    destinationZoneId: external.id,
    zoneNames: Object.fromEntries(zones.map((zone) => [zone.id, zone.name])),
    groups: groups.map((group) => ({
      id: group.id,
      kind: group.kind,
    })),
    devices: devices.map((device) => ({
      ...device,
      inScope: networkInScope(scope, device.networkId),
    })),
    networks: networks.map((network) => ({
      id: network.id,
      name: network.name,
      zoneId: network.zoneId ?? null,
    })),
    networkScope: scope,
    lockDnsExemptions: lockDnsExempt ?? undefined,
    familyfiMac: familyfiComputer,
    categoryWebsites: websites,
    // A filter rule's policies are the filter plugin's to keep. What is left blocks all internet
    // or is built in, and names no targets or websites of its own.
    rules: plannedRules.flatMap(({ kind, ...rule }) => (kind === RuleKind.filter ? [] : [{ ...rule, kind, targetIds: [], domains: [] }])),
  });
  const { policies: desiredRules, retainRuleIds, orphanRuleIds } = rulePlan;
  if (lockDnsExempt === null) {
    retainRuleIds.add(LOCK_DNS_RULE_ID);
    // Not applied: the pass is partial, and the next one tries again.
    failures.count += 1;
    failures.errors.push(say("errors.syncLockDnsKept"));
  }
  const desiredRuleKeys = new Set(desiredRules.map((item) => item.key));
  // While a group is not paused, its pause rule's policy is never kept for a blocked device out of
  // view if it still names another device: that one would stay blocked. Compared as `policyNamesMac`
  // does, never parsed: a malformed address on the gateway must not stop the pass.
  const ownBlocks = new Map(plannedRules.filter((rule) => rule.system && !rule.enabled).map((rule) => [rule.id, rule.blockedMacs]));
  const blocksAnother = (row: { ruleId: string; unifiPolicyId: string | null }) => {
    const own = ownBlocks.get(row.ruleId);
    const macs = gatewayCopies.get(row.unifiPolicyId ?? "")?.source?.trafficFilter?.macAddressFilter?.macAddresses ?? [];
    return own !== undefined && macs.some((mac) => !own.includes(mac.toLowerCase()));
  };

  for (const planned of desiredRules) {
    stillHeld();
    const write = rulePolicyWrite(planned);
    const fingerprint = policyFingerprint(write);
    const existing = rulePolicies.find(
      (row) => plannedRuleKey(row.ruleId, row.windowKey, row.zoneId) === planned.key && row.connectionIdentity === identity,
    );
    try {
      await applyDesiredRulePolicy(client, siteId, identity, revision, planned, write, fingerprint, existing, onGateway, gatewayCopies, adopted, fresh);
    } catch (error) {
      // Deleted while the gateway answered: nothing failed, and the next pass removes its policy.
      if (!(await prisma().rule.count({ where: { id: planned.ruleId } }))) continue;
      failures.count += 1;
      failures.note(error);
      if (existing) {
        // Its group may be going, whose records go just before its rules.
        await prisma().rulePolicy.updateMany({
          where: { id: existing.id },
          data: { lastError: failures.last(), desiredFingerprint: fingerprint, desiredRevision: revision, ...driftCleared(existing, fingerprint) },
        });
      } else {
        await prisma().rulePolicy.create({
          data: {
            ruleId: planned.ruleId,
            windowKey: planned.windowKey,
            connectionIdentity: identity,
            siteId,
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

  for (const row of rulePolicies) {
    stillHeld();
    const key = plannedRuleKey(row.ruleId, row.windowKey, row.zoneId);
    if (desiredRuleKeys.has(key)) continue;
    if (
      retainRuleIds.has(row.ruleId) &&
      !goneFromGateway(row.unifiPolicyId, onGateway) &&
      !policyNamesMac(gatewayCopies.get(row.unifiPolicyId ?? ""), familyfiComputer) &&
      !blocksAnother(row)
    ) continue;
    // Its rule may be deleted meanwhile, and its record with it, so a record already gone is fine.
    if (!row.unifiPolicyId) {
      await prisma().rulePolicy.deleteMany({ where: { id: row.id } });
      continue;
    }
    try {
      // D3: only delete the recorded unifiPolicyId — never adopt by name prefix.
      await deleteFromGateway(client, siteId, row.unifiPolicyId, onGateway);
      await prisma().rulePolicy.deleteMany({ where: { id: row.id } });
    } catch (error) {
      failures.count += 1;
      failures.note(error);
      await prisma().rulePolicy.updateMany({
        where: { id: row.id },
        data: { lastError: failures.last() },
      });
    }
  }
  return { plannedRules, orphanRuleIds, websites };
}

async function applyDesiredRulePolicy(
  client: UnifiClient,
  siteId: string,
  identity: string,
  revision: number,
  planned: PlannedRulePolicy,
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
        await prisma().rulePolicy.update({
          where: { id: existing.id },
          data: { desiredRevision: revision, observedFingerprint: fingerprint },
        });
      }
      return;
    }
    // Changed on the console: say what changed, then put FamilyFi's version back below.
    if (drift) await prisma().rulePolicy.update({ where: { id: existing.id }, data: drift });
  }
  if (unifiPolicyId && onGateway.has(unifiPolicyId)) {
    try {
      // D3: update only the recorded id — never search/adopt by FamilyFi name prefix.
      const current = await client.getPolicy(siteId, unifiPolicyId);
      if (existing) await prisma().rulePolicy.update({ where: { id: existing.id }, data: changing(existing, fingerprint, revision) });
      const updated = await client.updatePolicy(
        siteId,
        unifiPolicyId,
        toPolicyUpdate(current, { ...write, schedule: write.schedule ?? null }),
      );
      const observed = {
        unifiPolicyId: updated.id,
        desiredFingerprint: fingerprint,
        desiredRevision: revision,
        observedEnabled: updated.enabled,
        observedFingerprint: fingerprint,
        lastError: null as string | null,
        ...driftCleared(existing, fingerprint),
      };
      if (existing) {
        await prisma().rulePolicy.update({ where: { id: existing.id }, data: observed });
      } else {
        await prisma().rulePolicy.create({ // coverage-exempt: a policy ID always comes from an existing record
          data: {
            ruleId: planned.ruleId,
            windowKey: planned.windowKey,
            connectionIdentity: identity,
            siteId,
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
  if (existing) {
    await prisma().rulePolicy.update({
      where: { id: existing.id },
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
  await prisma().rulePolicy.create({
    data: {
      ruleId: planned.ruleId,
      windowKey: planned.windowKey,
      connectionIdentity: identity,
      siteId,
      unifiPolicyId: created.id,
      zoneId: planned.zoneId,
      ipVersion: IpVersion.dual,
      desiredFingerprint: fingerprint,
      desiredRevision: revision,
      observedEnabled: created.enabled,
      observedFingerprint: fingerprint,
    },
  });
}
