import { PolicyOperationIntent, Prisma } from "@prisma/client";
import { prisma } from "../db";
import type { OwnershipScope } from "./policy-ownership";
import type { FirewallPolicy, FirewallPolicyWrite } from "./types";

/**
 * How long a create with no answer may still turn up on the gateway: past it, it made nothing. A
 * gateway that keeps answering 5xx would otherwise leave a pending record every pass for a week.
 */
export const LOST_CREATE_GRACE_MS = 10 * 60 * 1000;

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
 * create still unmatched and older than `abandonBefore` made nothing, and is marked failed.
 */
export async function settleLostCreates(
  scope: OwnershipScope & { siteId: string },
  gatewayPolicies: FirewallPolicy[],
  options: { abandonBefore: Date },
): Promise<void> {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  const pending = await prisma().policyOperation.findMany({
    where: { ...where, intent: PolicyOperationIntent.create, status: "pending" },
    orderBy: { createdAt: "asc" },
  });
  if (pending.length === 0) return;
  const [claimed, creations] = await Promise.all([
    claimedPolicies(scope),
    prisma().policyOperation.findMany({
      where: { ...where, intent: PolicyOperationIntent.create, status: "applied" },
      select: { unifiPolicyId: true },
    }),
  ]);
  for (const creation of creations) claimed.add(creation.unifiPolicyId);
  const unclaimed = gatewayPolicies.filter((policy) => !claimed.has(policy.id));
  for (const operation of pending) {
    const match = operation.payload
      ? unclaimed.find((policy) => !claimed.has(policy.id) && carriesWrite(policy, operation.payload))
      : undefined;
    if (match) {
      claimed.add(match.id);
      await prisma().policyOperation.update({
        where: { id: operation.id },
        data: { status: "applied", unifiPolicyId: match.id, payload: Prisma.DbNull },
      });
    } else if (operation.createdAt < options.abandonBefore) {
      await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed", payload: Prisma.DbNull } });
    }
  }
}

/**
 * The policies on the gateway that FamilyFi created and no record points at: a lost create's, or
 * one whose pass stopped before recording it. A pass about to create the same write takes it back
 * instead (`reclaims`), and the orphan sweep removes the rest.
 */
export async function unrecordedCreates(scope: OwnershipScope & { siteId: string }, gatewayPolicies: FirewallPolicy[]): Promise<FirewallPolicy[]> {
  const creations = await prisma().policyOperation.findMany({
    where: { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId, intent: PolicyOperationIntent.create, status: "applied" },
    select: { unifiPolicyId: true },
  });
  const created = new Set(creations.map((creation) => creation.unifiPolicyId));
  const candidates = gatewayPolicies.filter((policy) => created.has(policy.id));
  if (candidates.length === 0) return [];
  const claimed = await claimedPolicies(scope);
  return candidates.filter((policy) => !claimed.has(policy.id));
}

/** The ids FamilyFi's own records and the filter plugin's hold for this console and site. */
async function claimedPolicies(scope: OwnershipScope & { siteId: string }): Promise<Set<string | null>> {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  const [appPolicies, rulePolicies] = await Promise.all([
    prisma().appPolicy.findMany({ where, select: { unifiPolicyId: true } }),
    prisma().rulePolicy.findMany({ where, select: { unifiPolicyId: true } }),
  ]);
  const claimed = new Set<string | null>([...appPolicies, ...rulePolicies].map((row) => row.unifiPolicyId));
  // The filter plugin's policies are claimed too, and it looks for its own lost creates.
  // Loaded here: the filter plugins import this module, so a static import would be a cycle.
  const { filterPolicyClaims } = await import("../plugins/filter/active");
  for (const id of (await filterPolicyClaims(scope.connectionIdentity, scope.siteId)).ids) claimed.add(id);
  return claimed;
}
