import { RuleLiftKind, RuleScope } from "@prisma/client";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, PROTECTIONS_RULE_ID } from "@/lib/rules";
import { prisma } from "./db";
import { clientForHousehold, connectionIdentity } from "./unifi/connection";
import { networkInScope, type NetworkScope } from "./unifi/scope";
import { currentHouseholdId } from "./household-context";

/**
 * Settings descope: strip unmanaged network ids from network-scoped rules.
 * Rules left with zero managed network ids are deleted (including recorded UniFi policies — D3);
 * Lock DNS and Block countries, which are never deleted, go back to people and things, off.
 * Returns counts for tests / callers.
 */
export async function pruneNetworkScopedRulesForScope(scope: NetworkScope): Promise<{
  pruned: number;
  deleted: number;
}> {
  const rules = await prisma().rule.findMany({ where: { scope: RuleScope.network } });
  let pruned = 0;
  let deleted = 0;
  for (const rule of rules) {
    const previous = [...new Set(rule.networkIds)].sort();
    const kept = previous.filter((id) => networkInScope(scope, id));
    if (kept.length === previous.length) {
      continue;
    }
    // Household protections stays on its networks with none left: back on groups with none, it would cover everyone.
    if (kept.length === 0 && rule.id === PROTECTIONS_RULE_ID) {
      await prisma().rule.update({ where: { id: rule.id }, data: { networkIds: [] } });
      pruned += 1;
      continue;
    }
    if (kept.length === 0 && (rule.id === LOCK_DNS_RULE_ID || rule.id === COUNTRIES_RULE_ID)) {
      await prisma().rule.update({
        where: { id: rule.id },
        data: { scope: RuleScope.group, networkIds: [], enabled: false, pauseActive: false, pauseUntil: null, pauseKind: RuleLiftKind.pause, pausedByAccountId: null, pausedByName: null },
      });
      pruned += 1;
      continue;
    }
    if (kept.length === 0) {
      await deleteNetworkRule(rule.id);
      deleted += 1;
      continue;
    }
    await prisma().rule.update({ where: { id: rule.id }, data: { networkIds: kept } });
    pruned += 1;
  }
  return { pruned, deleted };
}

async function deleteNetworkRule(id: string) {
  const existing = await prisma().rule.findUnique({
    where: { id },
    include: { policies: true },
  });
  if (!existing) return;
  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() } });
  if (household && household.connectionStatus !== "unconfigured" && household.unifiSiteId) {
    try {
      const client = await clientForHousehold(household);
      const identity = connectionIdentity(household);
      for (const policy of existing.policies) {
        if (policy.connectionIdentity !== identity || policy.siteId !== household.unifiSiteId) continue;
        if (!policy.unifiPolicyId) continue;
        try {
          await client.deletePolicy(household.unifiSiteId, policy.unifiPolicyId);
        } catch {
          // Desired-state delete still proceeds; Sync surfaces connection errors.
        }
      }
    } catch {
      // Proceed with desired-state cleanup.
    }
  }
  await prisma().rulePolicy.deleteMany({ where: { ruleId: id } });
  await prisma().rule.delete({ where: { id } });
}
