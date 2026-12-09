import { expect } from "vitest";
import { PolicyOwnerScope } from "@prisma/client";
import { prisma } from "@/server/db";
import { plannedKey } from "@/server/unifi/plan";
import { plannedRuleKey } from "@/server/unifi/plan-rules";
import { unifiScope } from "@/server/plugins/ownership";

const UNIFI = "familyfi.unifi";
const order = (a: { providerId: string; scope: string; key: string }, b: typeof a) =>
  `${a.providerId}|${a.scope}|${a.key}`.localeCompare(`${b.providerId}|${b.scope}|${b.key}`);

/** What the old tables say FamilyFi owns, in the neutral store's terms (issue 618, PR3 of issue 620). */
async function expectedObjects() {
  const [rules, apps, plugin] = await Promise.all([prisma().rulePolicy.findMany(), prisma().appPolicy.findMany({ orderBy: { createdAt: "asc" } }), prisma().filterPluginObject.findMany()]);
  const taken = new Set<string>();
  return [
    ...rules.map((row) => ({
      providerId: UNIFI,
      scope: unifiScope(row.connectionIdentity, row.siteId),
      key: plannedRuleKey(row.ruleId, row.windowKey, row.zoneId, row.groupKey),
      objectId: row.unifiPolicyId,
      objectType: row.objectKind as string,
      desiredFingerprint: row.desiredFingerprint,
      desiredRevision: row.desiredRevision,
      observedEnabled: row.observedEnabled,
      lastError: row.lastError,
    })),
    ...apps.map((row) => {
      const scope = unifiScope(row.connectionIdentity, row.siteId);
      let key = row.ownerScope === PolicyOwnerScope.group && !row.groupId ? `orphan:${row.id}` : plannedKey(row.ownerScope, row.groupId, row.zoneId);
      if (taken.has(`${scope}|${key}`)) key = `duplicate:${row.id}`;
      taken.add(`${scope}|${key}`);
      return {
        providerId: UNIFI,
        scope,
        key,
        objectId: row.unifiPolicyId,
        objectType: "firewall",
        desiredFingerprint: row.desiredFingerprint,
        desiredRevision: row.desiredRevision,
        observedEnabled: row.observedEnabled,
        lastError: row.lastError,
      };
    }),
    ...plugin.map((row) => ({
      providerId: row.pluginId,
      scope: "",
      key: row.key,
      objectId: row.objectId,
      objectType: "object",
      desiredFingerprint: row.fingerprint,
      desiredRevision: 0,
      observedEnabled: null,
      lastError: null,
    })),
  ].sort(order);
}

/** The old ownership tables and the neutral store hold the same records. */
export async function expectStoresInStep() {
  const actual = await prisma().providerObject.findMany({
    select: { providerId: true, scope: true, key: true, objectId: true, objectType: true, desiredFingerprint: true, desiredRevision: true, observedEnabled: true, lastError: true },
  });
  expect(actual.sort(order)).toEqual(await expectedObjects());
  const operations = await prisma().policyOperation.findMany({ orderBy: { id: "asc" } });
  const mirrored = await prisma().providerOperation.findMany({ orderBy: { id: "asc" } });
  expect(mirrored.map((row) => [row.id, row.providerId, row.scope, row.intent, row.objectType, row.objectId, row.status])).toEqual(
    operations.map((row) => [row.id, UNIFI, unifiScope(row.connectionIdentity, row.siteId), row.intent, row.objectKind, row.unifiPolicyId, row.status]),
  );
}
