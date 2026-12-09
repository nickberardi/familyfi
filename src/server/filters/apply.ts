/**
 * A sync pass's content filtering through a plugin other than UniFi: plan the entries, then create,
 * update and remove the plugin's objects so they match, keeping a record of each object FamilyFi
 * made, by id, in `FilterPluginObject`. FamilyFi changes only objects on that record (core case C5):
 * creates and updates first, removals last, so no block goes before its replacement exists.
 */

import { createHash } from "node:crypto";
import { prisma } from "../db";
import type { HostedPlugin } from "./adapters";
import { ownedEqual } from "./conformance/harness";
import type { FilterEntry, Reason, Refusal } from "./plugin";
import { normalised, translateEntries } from "./translate";

export type ObjectRecord = { key: string; objectId: string; fingerprint: string };

/** Where FamilyFi keeps what it made in a plugin's service. */
export type ObjectStore = {
  all(): Promise<ObjectRecord[]>;
  put(record: ObjectRecord): Promise<void>;
  drop(key: string): Promise<void>;
};

export function databaseStore(pluginId: string): ObjectStore {
  return {
    // Read from the neutral store, which a trigger keeps in step with `FilterPluginObject` (issue 618).
    all: async () => {
      const rows = await prisma().providerObject.findMany({ where: { providerId: pluginId, scope: "", objectId: { not: null } }, select: { key: true, objectId: true, desiredFingerprint: true } });
      return rows.map((row) => ({ key: row.key, objectId: row.objectId!, fingerprint: row.desiredFingerprint }));
    },
    put: async ({ key, objectId, fingerprint }) => {
      await prisma().filterPluginObject.upsert({ where: { pluginId_key: { pluginId, key } }, create: { pluginId, key, objectId, fingerprint }, update: { objectId, fingerprint } });
    },
    drop: async (key) => {
      await prisma().filterPluginObject.deleteMany({ where: { pluginId, key } });
    },
  };
}

export type ApplyResult = { created: number; updated: number; removed: number; refused: Refusal[] };

export async function applyPluginEntries(plugin: HostedPlugin, entries: FilterEntry[], store: ObjectStore, now: Date, reason: Reason): Promise<ApplyResult> {
  const catalog = entries.length ? await plugin.catalog() : [];
  const { policies, refused } = await plugin.plan(translateEntries(entries, plugin.capabilities, catalog, now).entries);
  const listed = new Map((await plugin.list()).map((object) => [object.id, object]));
  const records = new Map((await store.all()).map((record) => [record.key, record]));
  const result: ApplyResult = { created: 0, updated: 0, removed: 0, refused };
  for (const policy of policies) {
    const fingerprint = createHash("sha256").update(JSON.stringify(normalised(policy.body))).digest("hex");
    const record = records.get(policy.key);
    const current = record && listed.get(record.objectId);
    if (record && current) {
      if (!ownedEqual(policy, current)) {
        await plugin.update(record.objectId, policy);
        result.updated += 1;
      }
      if (record.fingerprint !== fingerprint) await store.put({ key: policy.key, objectId: record.objectId, fingerprint });
      continue;
    }
    // Not on record, or deleted in the service: made (again).
    const created = await plugin.create(policy);
    await store.put({ key: policy.key, objectId: created.id, fingerprint });
    result.created += 1;
  }
  const planned = new Set(policies.map((policy) => policy.key));
  for (const record of records.values()) {
    if (planned.has(record.key)) continue;
    if (listed.has(record.objectId)) await plugin.remove(record.objectId, reason);
    await store.drop(record.key);
    result.removed += 1;
  }
  return result;
}

/**
 * Leaving a plugin: removes every object on record, then the plugin's own `deregister()` removes
 * anything else it made. Nothing the parent made in the service is touched.
 */
export async function deregisterPlugin(plugin: HostedPlugin, store: ObjectStore, reason: Reason): Promise<void> {
  const listed = new Set((await plugin.list()).map((object) => object.id));
  for (const record of await store.all()) {
    if (listed.has(record.objectId)) await plugin.remove(record.objectId, reason);
    await store.drop(record.key);
  }
  await plugin.deregister(reason);
}
