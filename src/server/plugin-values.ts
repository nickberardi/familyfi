import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { currentHouseholdId, DEFAULT_HOUSEHOLD_ID } from "./household-context";
import type { FilterValue, PluginStore, PluginValue } from "./plugins/filter/plugin";

/**
 * The only file that reads or writes `PluginValue`. A plugin reaches its rows through a
 * `PluginStore`; the core reads and writes a rule's selections through the functions below.
 */

type Row = {
  id: string;
  houseId: string;
  plugin: string;
  scope: string;
  key: string;
  value: Prisma.JsonValue;
  createdAt: Date;
  updatedAt: Date;
};

function asPluginValue<T>(row: Row): PluginValue<T> {
  return { ...row, value: row.value as T };
}

/** A plugin's own storage in one scope, in the database. */
export function pluginStore(input: { plugin: string; scope: string }): PluginStore {
  const { plugin, scope } = input;
  return {
    async get<T>(key: string): Promise<T | null> {
      const row = await prisma().pluginValue.findUnique({
        where: { houseId_plugin_scope_key: { houseId: currentHouseholdId(), plugin, scope, key } },
      });
      return row ? (row.value as T) : null;
    },
    async set(key: string, value: unknown): Promise<void> {
      const houseId = currentHouseholdId();
      const json = value as Prisma.InputJsonValue;
      await prisma().pluginValue.upsert({
        where: { houseId_plugin_scope_key: { houseId, plugin, scope, key } },
        create: { houseId, plugin, scope, key, value: json },
        update: { value: json },
      });
    },
    async remove(key: string): Promise<void> {
      await prisma().pluginValue.deleteMany({ where: { houseId: currentHouseholdId(), plugin, scope, key } });
    },
    async list<T>(prefix = ""): Promise<PluginValue<T>[]> {
      const rows = await prisma().pluginValue.findMany({
        where: { houseId: currentHouseholdId(), plugin, scope, key: { startsWith: prefix } },
        orderBy: { key: "asc" },
      });
      return rows.map((row) => asPluginValue<T>(row));
    },
  };
}

/** The same four methods over a Map, for unit tests and the Mock. */
export function memoryPluginStore(): PluginStore {
  const rows = new Map<string, PluginValue>();
  let next = 0;
  return {
    async get<T>(key: string): Promise<T | null> {
      return rows.has(key) ? (rows.get(key)!.value as T) : null;
    },
    async set(key: string, value: unknown): Promise<void> {
      const now = new Date();
      const existing = rows.get(key);
      rows.set(key, existing
        ? { ...existing, value, updatedAt: now }
        : { id: String(++next), houseId: DEFAULT_HOUSEHOLD_ID, plugin: "memory", scope: "memory", key, value, createdAt: now, updatedAt: now });
    },
    async remove(key: string): Promise<void> {
      rows.delete(key);
    },
    async list<T>(prefix = ""): Promise<PluginValue<T>[]> {
      return [...rows.values()]
        .filter((row) => row.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) as PluginValue<T>[];
    },
  };
}

/** A plugin's scopes that start with `prefix`. */
export async function pluginScopes(plugin: string, prefix: string): Promise<string[]> {
  const rows = await prisma().pluginValue.findMany({
    where: { houseId: currentHouseholdId(), plugin, scope: { startsWith: prefix } },
    distinct: ["scope"],
    select: { scope: true },
  });
  return rows.map((row) => row.scope);
}

/** Removes everything a plugin keeps in one scope. */
export async function clearPluginScope(plugin: string, scope: string): Promise<void> {
  await prisma().pluginValue.deleteMany({ where: { houseId: currentHouseholdId(), plugin, scope } });
}

/** The scope that holds a rule's selections. */
export function ruleScope(ruleId: string): string {
  return "rule:" + ruleId;
}

/** Each rule's stored rows, by rule id and then by key. A rule with none has an empty object. */
export async function ruleFilterRows(
  plugin: string,
  ruleIds: string[],
): Promise<Map<string, Record<string, PluginValue<FilterValue>>>> {
  const result = new Map<string, Record<string, PluginValue<FilterValue>>>(ruleIds.map((id) => [id, {}]));
  if (ruleIds.length === 0) return result;
  const rows = await prisma().pluginValue.findMany({
    where: { houseId: currentHouseholdId(), plugin, scope: { in: ruleIds.map(ruleScope) } },
    orderBy: { key: "asc" },
  });
  for (const row of rows) {
    result.get(row.scope.slice("rule:".length))![row.key] = asPluginValue<FilterValue>(row);
  }
  return result;
}

/** Each rule's selections, by rule id: the values of ruleFilterRows. */
export async function ruleFilterValues(plugin: string, ruleIds: string[]): Promise<Map<string, Record<string, FilterValue>>> {
  const rows = await ruleFilterRows(plugin, ruleIds);
  return new Map(
    [...rows].map(([id, byKey]) => [id, Object.fromEntries(Object.entries(byKey).map(([key, row]) => [key, row.value]))]),
  );
}

/** Replaces a rule's selections with exactly these. */
export async function saveRuleFilterValues(
  tx: Prisma.TransactionClient,
  plugin: string,
  ruleId: string,
  values: Record<string, FilterValue>,
): Promise<void> {
  const houseId = currentHouseholdId();
  const scope = ruleScope(ruleId);
  await tx.pluginValue.deleteMany({ where: { houseId, plugin, scope } });
  const entries = Object.entries(values);
  if (entries.length === 0) return;
  await tx.pluginValue.createMany({
    data: entries.map(([key, value]) => ({ houseId, plugin, scope, key, value })),
  });
}

/** Removes a rule's selections, in the transaction that deletes the rule. */
export async function deleteRuleFilterValues(tx: Prisma.TransactionClient, ruleId: string): Promise<void> {
  await deleteRulesFilterValues(tx, [ruleId]);
}

/** Removes the selections of several rules, in the transaction that deletes them. */
export async function deleteRulesFilterValues(tx: Prisma.TransactionClient, ruleIds: string[]): Promise<void> {
  if (ruleIds.length === 0) return;
  await tx.pluginValue.deleteMany({ where: { houseId: currentHouseholdId(), scope: { in: ruleIds.map(ruleScope) } } });
}
