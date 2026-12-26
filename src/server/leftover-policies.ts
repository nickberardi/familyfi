import { PolicyOperationIntent, type Household } from "@prisma/client";
import { say, type Message } from "@/i18n/message";
import { leftoverPolicies, type CheckupPolicyBlocks, type SavedCheckupPolicy } from "@/lib/checkup";
import { BUILT_IN_NAMES } from "@/lib/rules";
import { prisma } from "./db";
import { builtInRule } from "./rules";
import type { UnifiClient } from "./unifi/client";
import { ownershipScope } from "./unifi/connection";
import { UnifiHttpError } from "./unifi/errors";
import { carriesWrite } from "./unifi/lost-creates";
import { selectExternalZone } from "./unifi/mapping";
import { expireDeleteConfirmations, type OwnershipScope } from "./unifi/policy-ownership";
import type { FirewallPolicy, FirewallZone } from "./unifi/types";

/**
 * Leftover policies: firewall policies on the gateway named with FamilyFi's prefix that no
 * FamilyFi record claims, most often left by an earlier install or a reset database. Checkup
 * lists them; FamilyFi deletes one only when an administrator ticks it and confirms, and records
 * that confirmation before the delete so the ownership guard lets that one delete through.
 */

/**
 * The gateway's user-made policies that no FamilyFi record claims for this console and site.
 * A policy a pending create may have made is left out: its answer may just not be back yet.
 */
export async function unrecordedPolicies(scope: OwnershipScope & { siteId: string }, gatewayPolicies: FirewallPolicy[]): Promise<FirewallPolicy[]> {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  const [appPolicies, rulePolicies, operations] = await Promise.all([
    prisma().appPolicy.findMany({ where, select: { unifiPolicyId: true } }),
    prisma().rulePolicy.findMany({ where, select: { unifiPolicyId: true } }),
    prisma().policyOperation.findMany({
      where: { ...where, intent: PolicyOperationIntent.create, status: { in: ["applied", "pending"] } },
      select: { status: true, unifiPolicyId: true, payload: true },
    }),
  ]);
  const claimed = new Set([...appPolicies, ...rulePolicies, ...operations.filter((row) => row.status === "applied")].map((row) => row.unifiPolicyId));
  const pending = operations.filter((row) => row.status === "pending" && row.payload).map((row) => row.payload);
  return gatewayPolicies.filter(
    (policy) => policy.metadata?.origin !== "SYSTEM_DEFINED" && !claimed.has(policy.id) && !pending.some((payload) => carriesWrite(policy, payload)),
  );
}

const BLOCKS: Record<string, CheckupPolicyBlocks> = {
  APPLICATION_CATEGORY: "categories",
  APPLICATION: "apps",
  DOMAIN: "websites",
  REGION: "countries",
};

/**
 * What each of FamilyFi's recorded policies on the gateway is for, by policy name: the rule's name,
 * Quarantine, or the group's name. A leftover with one of these names is an old copy. FamilyFi's own
 * words are a message, and a name the family typed is text: a built-in rule is known by its id, so a
 * rule they named "Quarantine" themselves keeps its name.
 */
export async function recordedPurposes(scope: OwnershipScope & { siteId: string }, gatewayPolicies: FirewallPolicy[]): Promise<Map<string, Message | string>> {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  const [appPolicies, rulePolicies] = await Promise.all([
    prisma().appPolicy.findMany({ where, select: { unifiPolicyId: true, ownerScope: true, group: { select: { name: true } } } }),
    prisma().rulePolicy.findMany({ where, select: { unifiPolicyId: true, rule: { select: { id: true, name: true } } } }),
  ]);
  const ruleName = (rule: { id: string; name: string }) => {
    const builtIn = builtInRule(rule);
    return builtIn ? say(BUILT_IN_NAMES[builtIn]) : rule.name;
  };
  const purpose = new Map<string | null, Message | string>([
    ...appPolicies.map((row) => [row.unifiPolicyId, row.ownerScope === "quarantine" ? say(BUILT_IN_NAMES.quarantine) : (row.group?.name ?? say("errors.leftoverOfGroup"))] as const),
    ...rulePolicies.map((row) => [row.unifiPolicyId, ruleName(row.rule)] as const),
  ]);
  const byName = new Map<string, Message | string>();
  for (const policy of gatewayPolicies) {
    const label = purpose.get(policy.id);
    if (label) byName.set(policy.name, label);
  }
  return byName;
}

/** A policy as Checkup describes it; `copyOf` names what FamilyFi's own policy of the same name is for. */
export function checkupPolicy(policy: FirewallPolicy, zones: FirewallZone[], copyOf?: Message | string): SavedCheckupPolicy {
  const filter = policy.destination?.trafficFilter;
  const internet = !filter && policy.destination?.zoneId === selectExternalZone(zones)?.id;
  const macs = policy.source?.trafficFilter?.macAddressFilter?.macAddresses;
  return {
    id: policy.id,
    name: policy.name,
    enabled: policy.enabled,
    blocks: policy.action?.type !== "ALLOW", // not shown: a code or name to match
    what: internet ? "internet" : (filter && BLOCKS[filter.type]) || "traffic",
    devices: macs ? macs.length : null,
    scheduled: Boolean(policy.schedule),
    ...(copyOf ? { copyOf } : {}),
  };
}

export type LeftoverRemovalResult = { removed: string[]; skipped: string[]; failed: string[] };

/**
 * Deletes the leftover policies an administrator confirmed. Each id is checked again against the
 * gateway as it is now: still there, still named like FamilyFi's, still claimed by no record.
 * Anything else is skipped, never deleted. The confirmation is recorded first, so the ownership
 * guard on `client` lets this delete, and only this one, through. The caller holds the reconcile
 * lock, so no pass records or creates a policy meanwhile.
 */
export async function removeLeftoverPolicies(household: Household, client: UnifiClient, policyIds: string[], stillHeld: () => void): Promise<LeftoverRemovalResult> {
  const siteId = household.unifiSiteId!;
  const scope = { connectionIdentity: ownershipScope(household).connectionIdentity, siteId };
  // A confirmation an earlier removal left behind no longer stands: only the ones this call records may.
  await expireDeleteConfirmations();
  const leftovers = new Map(leftoverPolicies(await unrecordedPolicies(scope, await client.listPolicies(siteId))).map((policy) => [policy.id, policy]));
  const removed: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const policyId of new Set(policyIds)) {
    stillHeld();
    const policy = leftovers.get(policyId);
    if (!policy) {
      skipped.push(policyId);
      continue;
    }
    const operation = await prisma().policyOperation.create({
      data: { intent: PolicyOperationIntent.delete, status: "confirmed", unifiPolicyId: policyId, payload: { name: policy.name }, ...scope },
    });
    // A pass that took over would not have seen this confirmation to fail it: stop before deleting.
    try {
      stillHeld();
    } catch (error) {
      await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed" } });
      throw error;
    }
    try {
      await client.deletePolicy(siteId, policyId);
    } catch (error) {
      if (!(error instanceof UnifiHttpError && error.status === 404)) {
        console.warn(`Leftover policy ${policyId} could not be removed:`, error);
        await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed" } });
        failed.push(policyId);
        continue;
      }
    }
    // Gone: no longer a confirmation, so nothing can use it to delete again, and sync prunes it.
    await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "removed" } });
    removed.push(policyId);
  }
  return { removed, skipped, failed };
}
