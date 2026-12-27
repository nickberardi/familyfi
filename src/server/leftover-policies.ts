import { PolicyOperationIntent, type Household } from "@prisma/client";
import { say, type Message } from "@/i18n/message";
import { leftoverPolicies, type CheckupPolicyBlocks, type SavedCheckupPolicy } from "@/lib/checkup";
import { BUILT_IN_NAMES } from "@/lib/rules";
import { prisma } from "./db";
import { contentFilterClaims, filterObjects, filterPolicyClaims } from "./plugins/filter/active";
import { builtInRule } from "./rules";
import type { UnifiClient } from "./unifi/client";
import { ownershipScope } from "./unifi/connection";
import { UnifiHttpError } from "./unifi/errors";
import { carriesWrite } from "./unifi/lost-creates";
import { selectExternalZone } from "./unifi/mapping";
import { expireDeleteConfirmations, type OwnershipScope } from "./unifi/policy-ownership";
import type { ContentFilterPolicy, FirewallPolicy, FirewallZone } from "./unifi/types";

/**
 * Leftover policies: firewall and content filtering policies on the gateway named with FamilyFi's
 * prefix that no FamilyFi record claims, most often left by an earlier install or a reset database. Checkup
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
  // The filter plugin's policies, and the creates it still waits on, are FamilyFi's too.
  const plugin = await filterPolicyClaims(scope.connectionIdentity, scope.siteId);
  const claimed = new Set<string | null>([...appPolicies, ...rulePolicies, ...operations.filter((row) => row.status === "applied")].map((row) => row.unifiPolicyId));
  for (const id of plugin.ids) claimed.add(id);
  const pending: unknown[] = [...operations.filter((row) => row.status === "pending" && row.payload).map((row) => row.payload), ...plugin.pending];
  return gatewayPolicies.filter(
    (policy) => policy.metadata?.origin !== "SYSTEM_DEFINED" && !claimed.has(policy.id) && !pending.some((payload) => carriesWrite(policy, payload)),
  );
}

/**
 * The gateway's content filtering policies that the filter plugin's records don't claim for this
 * console and site. While a create's answer never came, only a policy that was there before it is
 * left in: a new one may be the one that create made.
 */
export async function unrecordedContentFilters(scope: OwnershipScope & { siteId: string }, filters: ContentFilterPolicy[]): Promise<ContentFilterPolicy[]> {
  const claims = await contentFilterClaims(scope.connectionIdentity, scope.siteId);
  return filters.filter((filter) => !claims.ids.has(filter._id) && claims.unanswered.every((before) => before.has(filter._id)));
}

/**
 * The gateway's content filtering policies, or none when they can't be read: a console without
 * the list, or any other failure, which then never hides the firewall leftovers beside them.
 */
export async function listContentFilters(client: UnifiClient, siteId: string): Promise<ContentFilterPolicy[]> {
  try {
    return await client.listContentFilters(siteId);
  } catch (error) {
    if (!(error instanceof UnifiHttpError && error.status === 404)) console.warn("Content filtering policies could not be read for leftovers:", error);
    return [];
  }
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
export async function recordedPurposes(
  scope: OwnershipScope & { siteId: string },
  gatewayPolicies: FirewallPolicy[],
  contentFilters: ContentFilterPolicy[] = [],
): Promise<Map<string, Message | string>> {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  const [appPolicies, rulePolicies] = await Promise.all([
    prisma().appPolicy.findMany({ where, select: { unifiPolicyId: true, ownerScope: true, group: { select: { name: true } } } }),
    prisma().rulePolicy.findMany({ where, select: { unifiPolicyId: true, rule: { select: { id: true, name: true } } } }),
  ]);
  const ruleName = (rule: { id: string; name: string }) => {
    const builtIn = builtInRule(rule);
    return builtIn ? say(BUILT_IN_NAMES[builtIn]) : rule.name;
  };
  const objects = await filterObjects(scope.connectionIdentity, scope.siteId);
  const ruleNames = new Map(
    (await prisma().rule.findMany({ where: { id: { in: objects.map((object) => object.ruleId) } }, select: { id: true, name: true } })).map((rule) => [rule.id, ruleName(rule)]),
  );
  const purpose = new Map<string | null, Message | string>([
    ...objects.flatMap((object) => (ruleNames.has(object.ruleId) ? [[object.externalId, ruleNames.get(object.ruleId)!] as const] : [])),
    ...appPolicies.map((row) => [row.unifiPolicyId, row.ownerScope === "quarantine" ? say(BUILT_IN_NAMES.quarantine) : (row.group?.name ?? say("errors.leftoverOfGroup"))] as const),
    ...rulePolicies.map((row) => [row.unifiPolicyId, ruleName(row.rule)] as const),
  ]);
  const byName = new Map<string, Message | string>();
  for (const policy of [...gatewayPolicies.map((row) => ({ id: row.id, name: row.name })), ...contentFilters.map((row) => ({ id: row._id, name: row.name }))]) {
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

/** A content filtering policy as Checkup describes it: what it filters, by its categories and websites. */
export function checkupContentFilter(filter: ContentFilterPolicy, copyOf?: Message | string): SavedCheckupPolicy {
  return {
    id: filter._id,
    name: filter.name,
    enabled: filter.enabled,
    blocks: true,
    what: filter.categories.length > 0 ? "categories" : filter.block_list.length > 0 ? "websites" : "traffic",
    devices: filter.client_macs.length > 0 ? filter.client_macs.length : null,
    scheduled: filter.schedule.mode !== "ALWAYS", // not shown: a code or name to match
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
  const leftovers = new Map<string, { name: string; content: boolean }>([
    ...leftoverPolicies(await unrecordedPolicies(scope, await client.listPolicies(siteId))).map((policy) => [policy.id, { name: policy.name, content: false }] as const),
    ...leftoverPolicies(await unrecordedContentFilters(scope, await listContentFilters(client, siteId))).map((filter) => [filter._id, { name: filter.name, content: true }] as const),
  ]);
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
      if (policy.content) await client.deleteContentFilter(siteId, policyId);
      else await client.deletePolicy(siteId, policyId);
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
