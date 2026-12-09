/**
 * What FamilyFi owns on a UniFi console, read from the neutral store (issue 618, PR6 of issue 620).
 * Writes still go to `AppPolicy`, `RulePolicy` and `PolicyOperation`, and the database triggers of
 * migrations `20261212120000_provider_ownership` and `20261214120000_provider_object_keys` copy each one into `ProviderObject` and
 * `ProviderOperation` in the same transaction, under the same id. Every read goes through here, in
 * the old rows' shape, so the old tables are kept only as the rollback path until they are dropped.
 */

import type { IpVersion, PolicyObjectKind, PolicyOperationIntent, PolicyOwnerScope, Prisma } from "@prisma/client";
import { prisma } from "../../db";
import { unifiScope } from "../ownership";

export const UNIFI_PROVIDER = "familyfi.unifi";

/** A console and site; omitted, every one. */
export type RecordScope = { connectionIdentity: string; siteId: string };

const TABLE_APP = { path: ["table"], equals: "AppPolicy" } as const;
const TABLE_RULE = { path: ["table"], equals: "RulePolicy" } as const;

function where(scope?: RecordScope): Prisma.ProviderObjectWhereInput {
  return { providerId: UNIFI_PROVIDER, ...(scope ? { scope: unifiScope(scope.connectionIdentity, scope.siteId) } : {}) };
}

/** The console identity and site of a stored scope; the site never holds `|`. */
function splitScope(scope: string): RecordScope {
  const at = scope.lastIndexOf("|");
  return { connectionIdentity: scope.slice(0, at), siteId: scope.slice(at + 1) };
}

type ObjectRow = Prisma.ProviderObjectGetPayload<object>;
type Payload = Record<string, unknown>;

export type AppPolicyRecord = {
  id: string;
  connectionIdentity: string;
  siteId: string;
  unifiPolicyId: string | null;
  ownerScope: PolicyOwnerScope;
  groupId: string | null;
  zoneId: string;
  ipVersion: IpVersion;
  desiredFingerprint: string;
  desiredRevision: number;
  observedEnabled: boolean | null;
  observedFingerprint: string | null;
  lastError: string | null;
  gatewayDrift: Prisma.JsonValue;
  driftSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type RulePolicyRecord = Omit<AppPolicyRecord, "ownerScope" | "groupId"> & {
  ruleId: string;
  windowKey: string;
  groupKey: string;
  objectKind: PolicyObjectKind;
};

function common(row: ObjectRow) {
  const payload = row.payload as Payload;
  return {
    id: row.id,
    ...splitScope(row.scope),
    unifiPolicyId: row.objectId,
    zoneId: payload.zoneId as string,
    ipVersion: payload.ipVersion as IpVersion,
    desiredFingerprint: row.desiredFingerprint,
    desiredRevision: row.desiredRevision,
    observedEnabled: row.observedEnabled,
    observedFingerprint: row.observedFingerprint,
    lastError: row.lastError,
    gatewayDrift: row.drift,
    driftSeenAt: row.driftSeenAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function appRecord(row: ObjectRow): AppPolicyRecord {
  return { ...common(row), ownerScope: (row.payload as Payload).ownerScope as PolicyOwnerScope, groupId: row.groupId };
}

function ruleRecord(row: ObjectRow): RulePolicyRecord {
  const payload = row.payload as Payload;
  return { ...common(row), ruleId: row.ruleId!, windowKey: payload.windowKey as string, groupKey: payload.groupKey as string, objectKind: row.objectType as PolicyObjectKind };
}

/** Group and quarantine policies (the old `AppPolicy` rows), oldest first. */
export async function appPolicyRecords(scope?: RecordScope, filter: Prisma.ProviderObjectWhereInput = {}): Promise<AppPolicyRecord[]> {
  const rows = await prisma().providerObject.findMany({ where: { ...where(scope), ...filter, AND: [{ payload: TABLE_APP }, ...andOf(filter)] }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map(appRecord);
}

/** Quarantine's policies only. */
export function quarantineFilter(): Prisma.ProviderObjectWhereInput {
  return { AND: [{ payload: { path: ["ownerScope"], equals: "quarantine" } }] };
}

/** Rule policies (the old `RulePolicy` rows), oldest first. */
export async function rulePolicyRecords(scope?: RecordScope, filter: Prisma.ProviderObjectWhereInput = {}): Promise<RulePolicyRecord[]> {
  const rows = await prisma().providerObject.findMany({ where: { ...where(scope), ...filter, AND: [{ payload: TABLE_RULE }, ...andOf(filter)] }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map(ruleRecord);
}

function andOf(filter: Prisma.ProviderObjectWhereInput): Prisma.ProviderObjectWhereInput[] {
  const and = filter.AND;
  return and === undefined ? [] : Array.isArray(and) ? and : [and];
}

/** How many group, quarantine and rule policies match, each table's count. */
export async function countRecords(filter: Prisma.ProviderObjectWhereInput): Promise<{ app: number; rule: number }> {
  const [app, rule] = await Promise.all([
    prisma().providerObject.count({ where: { ...where(), ...filter, AND: [{ payload: TABLE_APP }, ...andOf(filter)] } }),
    prisma().providerObject.count({ where: { ...where(), ...filter, AND: [{ payload: TABLE_RULE }, ...andOf(filter)] } }),
  ]);
  return { app, rule };
}

/** The ids of every policy a record holds in this scope. */
export async function recordedObjectIds(scope: RecordScope): Promise<Set<string>> {
  const rows = await prisma().providerObject.findMany({ where: { ...where(scope), objectId: { not: null } }, select: { objectId: true } });
  return new Set(rows.map((row) => row.objectId!));
}

/** Whether a record or an applied create holds this policy id in this scope. */
export async function objectOnRecord(scope: RecordScope, objectId: string): Promise<boolean> {
  const scoped = { providerId: UNIFI_PROVIDER, scope: unifiScope(scope.connectionIdentity, scope.siteId) };
  const [objects, creations] = await Promise.all([
    prisma().providerObject.count({ where: { ...scoped, objectId } }),
    prisma().providerOperation.count({ where: { ...scoped, objectId, intent: "create", status: "applied" } }),
  ]);
  return objects + creations > 0;
}

export type OperationRecord = {
  id: string;
  intent: PolicyOperationIntent;
  appPolicyId: string | null;
  objectKind: PolicyObjectKind | null;
  payload: Prisma.JsonValue;
  payloadFingerprint: string | null;
  unifiPolicyId: string | null;
  status: string;
  createdAt: Date;
};

/** Operations (the old `PolicyOperation` rows) in this scope, oldest first. */
export async function operationRecords(
  scope: RecordScope,
  filter: { intent?: PolicyOperationIntent; status?: string | string[]; objectKind?: PolicyObjectKind | "any"; objectId?: string | "any"; since?: Date } = {},
): Promise<OperationRecord[]> {
  const rows = await prisma().providerOperation.findMany({ where: operationWhere(scope, filter), orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map((row) => ({
    id: row.id,
    intent: row.intent,
    appPolicyId: row.providerObjectId,
    objectKind: row.objectType as PolicyObjectKind | null,
    payload: row.payload,
    payloadFingerprint: row.payloadFingerprint,
    unifiPolicyId: row.objectId,
    status: row.status,
    createdAt: row.createdAt,
  }));
}

/** How many operations match. */
export async function countOperations(scope: RecordScope, filter: Parameters<typeof operationRecords>[1] = {}): Promise<number> {
  return prisma().providerOperation.count({ where: operationWhere(scope, filter) });
}

function operationWhere(scope: RecordScope, filter: NonNullable<Parameters<typeof operationRecords>[1]>): Prisma.ProviderOperationWhereInput {
  return {
    providerId: UNIFI_PROVIDER,
    scope: unifiScope(scope.connectionIdentity, scope.siteId),
    ...(filter.intent ? { intent: filter.intent } : {}),
    ...(filter.status ? { status: Array.isArray(filter.status) ? { in: filter.status } : filter.status } : {}),
    ...(filter.objectKind === "any" ? { objectType: { not: null } } : filter.objectKind ? { objectType: filter.objectKind } : {}),
    ...(filter.objectId === "any" ? { objectId: { not: null } } : filter.objectId ? { objectId: filter.objectId } : {}),
    ...(filter.since ? { createdAt: { gte: filter.since } } : {}),
  };
}
