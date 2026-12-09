/**
 * Core apply for any provider (issue 618, issue 620 PR6): plan the entries, then create, update and
 * remove the provider's objects so they match, keeping a record of each object FamilyFi made, by
 * id. FamilyFi changes only objects on that record (core case C5): creates and updates first,
 * removals last, so no block goes before its replacement exists. The rate limit is the caller's,
 * through `filters/queue.ts`.
 */

import { createHash } from "node:crypto";
import { ownedEqual } from "../filters/conformance/harness";
import type { FilterObject, PlannedPolicy, Reason, Refusal } from "../filters/plugin";
import { normalised } from "../filters/translate";

export type ObjectRecord = { key: string; objectId: string; fingerprint: string };

/** Where FamilyFi keeps what it made in a provider's service. */
export type ObjectStore = {
  all(): Promise<ObjectRecord[]>;
  put(record: ObjectRecord): Promise<void>;
  drop(key: string): Promise<void>;
};

export type ApplyResult = { created: number; updated: number; removed: number; refused: Refusal[] };

/** What apply needs of a provider: any capability's plan, list and writes. */
export type ApplyProvider<E> = {
  plan(entries: E[]): { policies: PlannedPolicy[]; refused: Refusal[] } | Promise<{ policies: PlannedPolicy[]; refused: Refusal[] }>;
  list(): Promise<FilterObject[]>;
  create(policy: PlannedPolicy): Promise<FilterObject>;
  update(id: string, policy: PlannedPolicy): Promise<FilterObject>;
  remove(id: string, reason: Reason): Promise<void>;
};

export async function applyEntries<E>(provider: ApplyProvider<E>, entries: E[], store: ObjectStore, reason: Reason): Promise<ApplyResult> {
  const { policies, refused } = await provider.plan(entries);
  const listed = new Map((await provider.list()).map((object) => [object.id, object]));
  const records = new Map((await store.all()).map((record) => [record.key, record]));
  const result: ApplyResult = { created: 0, updated: 0, removed: 0, refused };
  for (const policy of policies) {
    const fingerprint = createHash("sha256").update(JSON.stringify(normalised(policy.body))).digest("hex");
    const record = records.get(policy.key);
    const current = record && listed.get(record.objectId);
    if (record && current) {
      if (!ownedEqual(policy, current)) {
        await provider.update(record.objectId, policy);
        result.updated += 1;
      }
      if (record.fingerprint !== fingerprint) await store.put({ key: policy.key, objectId: record.objectId, fingerprint });
      continue;
    }
    // Not on record, or deleted in the service: made (again).
    const created = await provider.create(policy);
    await store.put({ key: policy.key, objectId: created.id, fingerprint });
    result.created += 1;
  }
  const planned = new Set(policies.map((policy) => policy.key));
  for (const record of records.values()) {
    if (planned.has(record.key)) continue;
    if (listed.has(record.objectId)) await provider.remove(record.objectId, reason);
    await store.drop(record.key);
    result.removed += 1;
  }
  return result;
}
