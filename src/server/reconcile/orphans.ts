/** Policies FamilyFi made that nothing records any more. */
import { PolicyOperationIntent } from "@prisma/client";
import { prisma } from "../db";
import { filterPolicyClaims } from "../plugins/filter/active";
import type { UnifiClient } from "../unifi/client";
import { deleteFromGateway } from "../unifi/owned-policies";

/**
 * Deletes policies FamilyFi created on this console and site that no ownership record
 * points at any more. A rule, group or console change drops its records even when the
 * UniFi delete failed, which used to leave the policy enforcing on the gateway with
 * nothing to clean it up. The creation record is the evidence it is ours, never its name.
 */
export async function removeOrphanedPolicies(
  client: UnifiClient,
  siteId: string,
  identity: string,
  onGateway: Set<string>,
  fresh: ReadonlySet<string>,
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
  const recorded = new Set<string | null>([...appPolicies, ...rulePolicies].map((row) => row.unifiPolicyId));
  // A policy the filter plugin took over, or made after a core rule's delete failed, is still recorded.
  for (const id of (await filterPolicyClaims(identity, siteId)).ids) recorded.add(id);
  const errors: unknown[] = [];
  for (const creation of creations) {
    const policyId = creation.unifiPolicyId!;
    if (recorded.has(policyId) || fresh.has(policyId)) continue;
    stillHeld();
    try {
      await deleteFromGateway(client, siteId, policyId, onGateway);
      // Gone from the gateway and from the records: no longer evidence of anything.
      await prisma().policyOperation.update({ where: { id: creation.id }, data: { status: "removed" } });
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}
