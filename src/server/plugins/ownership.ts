/**
 * The neutral ownership store (issue 618, issue 606 part A): what any provider created, in
 * `ProviderObject`, and its writes, in `ProviderOperation`. Database triggers (migrations
 * `20261212120000_provider_ownership` and `20261214120000_provider_object_keys`) copy every write to
 * `RulePolicy`, `AppPolicy`, `FilterPluginObject` and `PolicyOperation` into these tables in the same
 * transaction. Every read is from these tables (`plugins/unifi/records.ts`, `databaseStore`); the old
 * tables are written only as the rollback path. Content filter plugins other than UniFi write here
 * directly (`databaseStore`) and no longer write `FilterPluginObject`, so its trigger has nothing to
 * copy; the PR that moves the UniFi writers here must also drop or reverse the other triggers, or both
 * would write the same rows.
 */

import { Prisma, type PolicyOperationIntent } from "@prisma/client";
import { prisma } from "../db";
import type { ObjectRecord, ObjectStore } from "../filters/apply";

/** The scope UniFi objects are recorded under: the console's connection identity and site. */
export function unifiScope(connectionIdentity: string, siteId: string): string {
  return `${connectionIdentity}|${siteId}`;
}

export type ProviderStore = ObjectStore & {
  /** Records a write before it is sent, so a lost create can be found again. Returns its id. */
  begin(operation: { capability: string; intent: PolicyOperationIntent; objectType?: string; objectId?: string; payload?: Prisma.InputJsonValue }): Promise<string>;
  /** Settles a recorded write: applied (with the id the service gave), failed or removed. */
  settle(id: string, status: "applied" | "failed" | "removed", objectId?: string): Promise<void>;
};

/** One provider's records in one scope, as an `ObjectStore` with its operation log. */
export function providerStore(providerId: string, scope: string, capability = "content_filtering", objectType = "object"): ProviderStore {
  return {
    all: async (): Promise<ObjectRecord[]> => {
      const rows = await prisma().providerObject.findMany({ where: { providerId, scope, objectId: { not: null } }, select: { key: true, objectId: true, desiredFingerprint: true } });
      return rows.map((row) => ({ key: row.key, objectId: row.objectId!, fingerprint: row.desiredFingerprint }));
    },
    put: async ({ key, objectId, fingerprint }) => {
      await prisma().providerObject.upsert({
        where: { providerId_scope_key: { providerId, scope, key } },
        create: { providerId, scope, key, capability, objectType, objectId, payload: {}, desiredFingerprint: fingerprint, desiredRevision: 0 },
        update: { objectId, desiredFingerprint: fingerprint },
      });
    },
    drop: async (key) => {
      await prisma().providerObject.deleteMany({ where: { providerId, scope, key } });
    },
    begin: async ({ capability: kind, intent, objectType: type, objectId, payload }) => {
      const row = await prisma().providerOperation.create({ data: { providerId, scope, capability: kind, intent, objectType: type, objectId, payload, status: "pending" } });
      return row.id;
    },
    settle: async (id, status, objectId) => {
      await prisma().providerOperation.update({ where: { id }, data: { status, ...(objectId ? { objectId } : {}), payload: Prisma.DbNull } });
    },
  };
}
