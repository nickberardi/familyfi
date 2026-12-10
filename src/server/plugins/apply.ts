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

/**
 * What a provider adds to core apply for objects it records itself, with what the service last
 * showed (issue 620): the UniFi gateway's internet and quarantine policies. With hooks, the record
 * decides whether an object needs a write, a lost create is taken back rather than made again, and
 * an object whose write fails is noted on its record while the rest of the pass goes on.
 */
export type ApplyHooks<R extends AppliedRecord> = {
  /** Before each object: throws when the pass must stop (it lost its lock). */
  step(): void;
  fingerprint(policy: PlannedPolicy): string;
  /** True when the object needs no write. May note what someone changed on it in the service. */
  settled(policy: PlannedPolicy, record: R, fingerprint: string): Promise<boolean>;
  /** The update failed because the object is gone from the service: it is made again instead. */
  gone(error: unknown): boolean;
  /** An object a lost create already made with exactly this policy, taken back. */
  adopt(policy: PlannedPolicy): FilterObject | undefined;
  /** Records an object the service holds as planned, in place of `store.put`. */
  confirm(policy: PlannedPolicy, object: FilterObject, fingerprint: string, record: R | undefined): Promise<void>;
  /** Notes a failed write on the object's record. */
  failed(policy: PlannedPolicy, error: unknown, fingerprint: string, record: R | undefined): Promise<void>;
  /** An object no longer planned that stays as it is this pass. */
  keep(record: R): boolean;
  /** Drops one record, in place of `store.drop`. */
  forget(record: R): Promise<void>;
  /** Notes a failed removal on the record. */
  removeFailed(record: R, error: unknown): Promise<void>;
};

/** A record as hooks see it: an object not yet made, or whose create failed, has no id. */
export type AppliedRecord = { key: string; objectId: string | null };

export type HookedResult = ApplyResult & { failures: unknown[] };

/**
 * Core apply with a provider's hooks (`ApplyHooks`), over the records it keeps. Creates and updates
 * first, removals last; a failed object is noted and counted, and the pass goes on. `records` may
 * hold more than one record of a key: the oldest holds the object, and every record of a key no
 * longer planned goes.
 */
export async function applyEntriesWith<E, R extends AppliedRecord>(
  provider: ApplyProvider<E>,
  entries: E[],
  records: readonly R[],
  hooks: ApplyHooks<R>,
  reason: Reason,
): Promise<HookedResult> {
  const { policies, refused } = await provider.plan(entries);
  const listed = new Set((await provider.list()).map((object) => object.id));
  const result: HookedResult = { created: 0, updated: 0, removed: 0, refused, failures: [] };
  for (const policy of policies) {
    hooks.step();
    const fingerprint = hooks.fingerprint(policy);
    const record = records.find((item) => item.key === policy.key);
    try {
      const objectId = record?.objectId;
      if (record && objectId && listed.has(objectId)) {
        if (await hooks.settled(policy, record, fingerprint)) continue;
        try {
          await hooks.confirm(policy, await provider.update(objectId, policy), fingerprint, record);
          result.updated += 1;
          continue;
        } catch (error) {
          if (!hooks.gone(error)) throw error;
        }
      }
      // Not on record, or gone from the service: made (again), unless a lost create made it.
      const object = hooks.adopt(policy) ?? (await provider.create(policy));
      await hooks.confirm(policy, object, fingerprint, record);
      result.created += 1;
    } catch (error) {
      result.failures.push(error);
      await hooks.failed(policy, error, fingerprint, record);
    }
  }
  const planned = new Set(policies.map((policy) => policy.key));
  for (const record of records) {
    hooks.step();
    if (planned.has(record.key) || hooks.keep(record)) continue;
    if (!record.objectId) {
      await hooks.forget(record);
      continue;
    }
    try {
      await provider.remove(record.objectId, reason);
      await hooks.forget(record);
      result.removed += 1;
    } catch (error) {
      result.failures.push(error);
      await hooks.removeFailed(record, error);
    }
  }
  return result;
}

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
