import { PolicyOperationIntent, Prisma } from "@prisma/client";
import { prisma } from "../db";
import type { OwnershipScope } from "../unifi/policy-ownership";
import type { ContentPolicy, FirewallPolicy, FirewallPolicyWrite } from "../unifi/types";
import { operationRecords, recordedObjectIds } from "./unifi/records";

/**
 * Lost creates, over the neutral operation log (issue 618, PR6 of issue 620): a create whose answer
 * was lost is matched to an object the provider's own list returns, by its whole payload, never by
 * name. The list is the provider's evidence; UniFi's is its firewall and content-filter policies.
 */

/**
 * Whether `actual` holds everything `expected` sent. The gateway answers with its own key order,
 * its own order for lists such as MAC addresses, and defaults the write left out, so a policy
 * carries a write when every field the write set is there with the same value, wherever it sits.
 */
export function carriesWrite(actual: unknown, expected: unknown): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    const left = [...actual];
    return expected.every((item) => {
      const index = left.findIndex((candidate) => carriesWrite(candidate, item));
      if (index < 0) return false;
      left.splice(index, 1);
      return true;
    });
  }
  if (typeof expected === "object") {
    if (typeof actual !== "object" || actual === null || Array.isArray(actual)) return false;
    return Object.entries(expected).every(
      ([key, value]) => value === undefined || carriesWrite((actual as Record<string, unknown>)[key], value),
    );
  }
  return actual === expected;
}

/**
 * Whether a policy a lost create made can stand for `write` as it is. Every field the write sets
 * must match, and a write with no schedule takes only a policy with none: a window's policy left
 * by a lost create must never stand for the always-on policy its rule now wants.
 */
export function reclaims(policy: FirewallPolicy, write: FirewallPolicyWrite): boolean {
  return carriesWrite(policy, { ...JSON.parse(JSON.stringify(write)), schedule: write.schedule ?? null });
}

/**
 * Finds the policies that creates whose answer was lost made. A pending create is matched to a
 * policy on the gateway that no record claims and that carries the whole write it sent; that
 * policy is recorded as the create's, so the orphan sweep removes it like any other unclaimed
 * one. Never by name alone: the evidence is our own creation record plus the whole payload. A
 * create still unmatched and older than `abandonBefore` made nothing, and is marked failed. Returns
 * the policies matched, which a pass about to create the same write records instead.
 *
 * A content-filter create (the UniFi plugin's, `objectKind: content`) is matched the same way
 * against `options.contentPolicies`; without that list it is left as it is, never abandoned unseen.
 * Content policies matched are added to `options.adoptedContent`.
 */
export async function settleLostCreates(
  scope: OwnershipScope & { siteId: string },
  gatewayPolicies: FirewallPolicy[],
  options: { abandonBefore: Date; contentPolicies?: ContentPolicy[]; adoptedContent?: ContentPolicy[] },
): Promise<FirewallPolicy[]> {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  const pending = await operationRecords(where, { intent: PolicyOperationIntent.create, status: "pending" });
  if (pending.length === 0) return [];
  const [records, creations] = await Promise.all([recordedObjectIds(where), operationRecords(where, { intent: PolicyOperationIntent.create, status: "applied" })]);
  const claimed = new Set<string | null>([...records, ...creations.map((row) => row.unifiPolicyId)]);
  const unclaimed = gatewayPolicies.filter((policy) => !claimed.has(policy.id));
  const matched: FirewallPolicy[] = [];
  for (const operation of pending) {
    if (operation.objectKind === "content") {
      if (!options.contentPolicies) continue;
      const found = operation.payload
        ? options.contentPolicies.find((policy) => !claimed.has(policy._id) && carriesWrite(policy, operation.payload))
        : undefined;
      if (found) {
        claimed.add(found._id);
        options.adoptedContent?.push(found);
      }
      await settle(operation, found?._id, options.abandonBefore);
      continue;
    }
    const match = operation.payload
      ? unclaimed.find((policy) => !claimed.has(policy.id) && carriesWrite(policy, operation.payload))
      : undefined;
    if (match) {
      claimed.add(match.id);
      matched.push(match);
    }
    await settle(operation, match?.id, options.abandonBefore);
  }
  return matched;
}

/** Records what a pending create made, or, once it is older than `abandonBefore` with nothing found, that it made nothing. */
async function settle(operation: { id: string; createdAt: Date }, objectId: string | undefined, abandonBefore: Date) {
  if (objectId) {
    await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "applied", unifiPolicyId: objectId, payload: Prisma.DbNull } });
  } else if (operation.createdAt < abandonBefore) {
    await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed", payload: Prisma.DbNull } });
  }
}
