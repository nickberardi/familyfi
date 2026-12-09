/**
 * A sync pass's content filtering through a plugin other than UniFi: plan the entries, then create,
 * update and remove the plugin's objects so they match, keeping a record of each object FamilyFi
 * made, by id, in `FilterPluginObject`. FamilyFi changes only objects on that record (core case C5):
 * creates and updates first, removals last, so no block goes before its replacement exists.
 */

import { prisma } from "../db";
import { applyEntries, type ApplyResult, type ObjectStore } from "../plugins/apply";
import type { HostedPlugin } from "./adapters";
import type { FilterEntry, Reason } from "./plugin";
import { translateEntries } from "./translate";

export type { ApplyResult, ObjectRecord, ObjectStore } from "../plugins/apply";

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

/** A content filter plugin's pass: its entries translated against its catalog, then core apply. */
export async function applyPluginEntries(plugin: HostedPlugin, entries: FilterEntry[], store: ObjectStore, now: Date, reason: Reason): Promise<ApplyResult> {
  const catalog = entries.length ? await plugin.catalog() : [];
  return applyEntries(plugin, translateEntries(entries, plugin.capabilities, catalog, now).entries, store, reason);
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
