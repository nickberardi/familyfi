/**
 * Quarantine's firewall policies, and the internet policies groups used to have of their own, through
 * core apply (issue 618, issue 620): the UniFi network blocking provider's hooks for
 * `applyEntriesWith`. They keep what sync's own write path kept, on the same records: each policy's
 * `AppPolicy` row (copied into `ProviderObject` by its trigger until PR15 drops the old tables), its
 * write fingerprint, what someone changed on the console, the policy a lost create made, and the
 * error of a failed write. A create is recorded in `PolicyOperation` before it is sent, as before.
 */

import { isDeepStrictEqual } from "node:util";
import { IpVersion, PolicyOperationIntent, PolicyOwnerScope, Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import type { CompiledEntry } from "@/server/entries/compile";
import type { FilterObject, PlannedPolicy, Reason } from "@/server/filters/plugin";
import { FIREWALL_KIND } from "@/server/filters/plugins/unifi/plugin";
import type { UnifiClient } from "@/server/unifi/client";
import { policyFingerprint } from "@/server/unifi/fingerprint";
import { toPolicyUpdate } from "@/server/unifi/payloads";
import { plannedKey, type PlannedPolicy as InternetPlannedPolicy } from "@/server/unifi/plan";
import type { FirewallPolicy, FirewallPolicyWrite } from "@/server/unifi/types";
import { applyEntriesWith, type ApplyHooks, type ApplyProvider, type HookedResult } from "../apply";
import { reclaims } from "../lost-creates";
import { gatewayDrift, goneOnGateway, refusedByGateway } from "./health";
import { internetWrite, policyNamesMac } from "./network-blocking";
import { planQuarantineFromEntries, type EntryTopology } from "./plan-entries";
import type { AppPolicyRecord } from "./records";

/** How soon the same console change seen again counts as the gateway's own doing, not a person's. */
const DRIFT_REPEAT_MS = 10 * 60_000;

/**
 * What someone changed on a policy FamilyFi last confirmed as `fingerprint`, as the data to record,
 * or null when the gateway's copy still carries FamilyFi's write. A policy FamilyFi has not yet
 * confirmed, or whose last write failed, differs because of FamilyFi, not the console.
 */
export function consoleDrift(
  existing: { desiredFingerprint: string; observedFingerprint: string | null; lastError: string | null; gatewayDrift: Prisma.JsonValue; driftSeenAt: Date | null },
  copy: FirewallPolicy | undefined,
  write: FirewallPolicyWrite,
  fingerprint: string,
  now = new Date(),
): { gatewayDrift: Prisma.InputJsonValue; driftSeenAt: Date } | null {
  if (!copy || existing.observedFingerprint !== fingerprint || existing.desiredFingerprint !== fingerprint || existing.lastError) return null;
  const changes = gatewayDrift(copy, write);
  if (!changes.length) return null;
  // The same change back again soon after FamilyFi wrote it back looks like the gateway itself
  // rewriting it: still write it back, but keep the note's time, so a dismissal holds.
  const repeat =
    existing.driftSeenAt !== null && now.getTime() - existing.driftSeenAt.getTime() < DRIFT_REPEAT_MS && isDeepStrictEqual(existing.gatewayDrift, JSON.parse(JSON.stringify(changes)));
  if (repeat) console.warn("A FamilyFi policy changed back the same way again soon after FamilyFi wrote it back:", changes);
  return { gatewayDrift: changes as Prisma.InputJsonValue, driftSeenAt: repeat ? existing.driftSeenAt! : now };
}

/** FamilyFi changed the policy itself: what the console changed before no longer compares. */
export function driftCleared(existing: { desiredFingerprint: string } | undefined, fingerprint: string) {
  return existing && existing.desiredFingerprint !== fingerprint ? { gatewayDrift: Prisma.DbNull, driftSeenAt: null } : {};
}

/** Deletes a policy FamilyFi owns. One already gone from the gateway counts as deleted. */
export async function deleteFromGateway(client: UnifiClient, siteId: string, policyId: string, onGateway: Set<string>) {
  if (onGateway.has(policyId)) {
    try {
      await client.deletePolicy(siteId, policyId);
    } catch (error) {
      if (!goneOnGateway(error)) throw error;
    }
  }
  onGateway.delete(policyId);
}

/**
 * Creates a policy and records the creation, which is the evidence it is ours. A create the
 * gateway refused is marked failed, so a policy it keeps refusing leaves no open operation behind;
 * one whose answer was lost stays pending until the next pass finds its policy.
 */
async function createOwnedPolicy(client: UnifiClient, siteId: string, identity: string, write: FirewallPolicyWrite, fingerprint: string, onGateway: Set<string>) {
  const operation = await prisma().policyOperation.create({
    data: {
      intent: PolicyOperationIntent.create,
      connectionIdentity: identity,
      siteId,
      payloadFingerprint: fingerprint,
      payload: write as Prisma.InputJsonValue,
      status: "pending",
    },
  });
  let created: FirewallPolicy;
  try {
    created = await client.createPolicy(siteId, write);
  } catch (error) {
    // Only a refusal is known to have created nothing. A lost answer, or a 5xx a proxy may have
    // sent after the gateway committed the create, stays pending.
    if (refusedByGateway(error)) {
      await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed", payload: Prisma.DbNull } });
    }
    throw error;
  }
  onGateway.add(created.id);
  await prisma().policyOperation.update({
    where: { id: operation.id },
    data: { status: "applied", unifiPolicyId: created.id, payload: Prisma.DbNull },
  });
  return created;
}

const asObject = (policy: FirewallPolicy): FilterObject => ({ id: policy.id, kind: FIREWALL_KIND, name: policy.name, body: policy as unknown as Record<string, unknown> });
const writeOf = (policy: PlannedPolicy) => policy.body as unknown as FirewallPolicyWrite;

export type InternetPass = {
  client: UnifiClient;
  siteId: string;
  identity: string;
  revision: number;
  topology: EntryTopology;
  /** What the gateway holds now, kept current as the pass creates and deletes. */
  onGateway: Set<string>;
  /** Each policy as the gateway held it at the start of the pass. */
  gatewayCopies: Map<string, FirewallPolicy>;
  /** Policies lost creates made; one taken back leaves the list. */
  adopted: FirewallPolicy[];
  familyfiMac: string | null;
  /** Throws when the pass lost its lock. */
  step(): void;
  /** Counts a failure for the run and gives the text to keep on its record. */
  note(error: unknown): string;
};

type InternetRecord = AppPolicyRecord & { key: string; objectId: string | null };

/**
 * Applies quarantine's compiled entries as one policy per zone, and removes the internet policies
 * that are no longer planned, unless they stay while their devices are out of view.
 */
export async function applyInternetPolicies(pass: InternetPass, entries: CompiledEntry[], rows: AppPolicyRecord[], reason: Reason): Promise<HookedResult> {
  const { client, siteId, identity, revision, onGateway, gatewayCopies, adopted } = pass;
  let retainOwners = new Set<string>();
  const planned = new Map<string, InternetPlannedPolicy>();
  const provider: ApplyProvider<CompiledEntry> = {
    plan(input) {
      const plan = planQuarantineFromEntries(input, pass.topology);
      retainOwners = plan.retainOwners;
      const holders = input.filter((entry) => entry.slot.holder === "quarantine");
      const policies = plan.policies.map((item): PlannedPolicy => {
        planned.set(item.key, item);
        const body = internetWrite(item).write as unknown as Record<string, unknown>;
        return { key: item.key, entryKeys: holders.map((entry) => entry.key), kind: FIREWALL_KIND, name: item.name, body, owned: Object.keys(body), reason: holders[0]!.reason };
      });
      return { policies, refused: [] };
    },
    async list() {
      return [...onGateway].map((id) => ({ id, kind: FIREWALL_KIND, name: "", body: {} }));
    },
    async create(policy) {
      const write = writeOf(policy);
      return asObject(await createOwnedPolicy(client, siteId, identity, write, policyFingerprint(write), onGateway));
    },
    async update(id, policy) {
      const write = writeOf(policy);
      const current = await client.getPolicy(siteId, id);
      return asObject(await client.updatePolicy(siteId, id, toPolicyUpdate(current, { ...write, schedule: write.schedule ?? null })));
    },
    async remove(id) {
      await deleteFromGateway(client, siteId, id, onGateway);
    },
  };
  const scopeOf = (key: string) => {
    const item = planned.get(key)!;
    return { ownerScope: item.ownerScope === "group" ? PolicyOwnerScope.group : PolicyOwnerScope.quarantine, groupId: item.groupId, zoneId: item.zoneId };
  };
  const hooks: ApplyHooks<InternetRecord> = {
    step: pass.step,
    fingerprint: (policy) => policyFingerprint(writeOf(policy)),
    async settled(policy, existing, fingerprint) {
      if (existing.desiredFingerprint !== fingerprint || existing.lastError) return false;
      const drift = consoleDrift(existing, gatewayCopies.get(existing.objectId!), writeOf(policy), fingerprint);
      if (!drift) {
        // Recorded once when it was last confirmed, not rewritten every pass.
        if (existing.observedFingerprint !== fingerprint) {
          await prisma().appPolicy.update({ where: { id: existing.id }, data: { desiredRevision: revision, observedFingerprint: fingerprint } });
        }
        return true;
      }
      // Changed on the console: say what changed, then put FamilyFi's version back.
      await prisma().appPolicy.update({ where: { id: existing.id }, data: drift });
      return false;
    },
    gone: goneOnGateway,
    adopt(policy) {
      // A lost create already made this very policy: record it rather than make a second, which
      // would leave the sweep deleting the one that works if this create failed.
      const reclaimed = adopted.findIndex((item) => reclaims(item, writeOf(policy)));
      return reclaimed >= 0 ? asObject(adopted.splice(reclaimed, 1)[0]!) : undefined;
    },
    async confirm(policy, object, fingerprint, existing) {
      const observed = {
        unifiPolicyId: object.id,
        desiredFingerprint: fingerprint,
        desiredRevision: revision,
        observedEnabled: (object.body as { enabled: boolean }).enabled,
        observedFingerprint: fingerprint,
        lastError: null as string | null,
        ...driftCleared(existing, fingerprint),
      };
      if (existing) await prisma().appPolicy.update({ where: { id: existing.id }, data: observed });
      else await prisma().appPolicy.create({ data: { connectionIdentity: identity, siteId, ...scopeOf(policy.key), ipVersion: IpVersion.dual, ...observed } });
    },
    async failed(policy, error, fingerprint, existing) {
      const lastError = pass.note(error);
      if (existing) {
        await prisma().appPolicy.update({ where: { id: existing.id }, data: { lastError, desiredFingerprint: fingerprint, desiredRevision: revision, ...driftCleared(existing, fingerprint) } });
      } else {
        await prisma().appPolicy.create({
          data: { connectionIdentity: identity, siteId, ...scopeOf(policy.key), ipVersion: IpVersion.dual, desiredFingerprint: fingerprint, desiredRevision: revision, lastError },
        });
      }
    },
    keep(row) {
      const owner = row.ownerScope === PolicyOwnerScope.quarantine ? "quarantine" : `group:${row.groupId}`;
      // Kept while its devices are out of view, unless the console already removed it.
      // Never one that still names the computer FamilyFi runs on.
      const gone = Boolean(row.objectId) && !onGateway.has(row.objectId!);
      return retainOwners.has(owner) && !gone && !policyNamesMac(gatewayCopies.get(row.objectId ?? ""), pass.familyfiMac);
    },
    async forget(row) {
      await prisma().appPolicy.delete({ where: { id: row.id } });
    },
    async removeFailed(row, error) {
      await prisma().appPolicy.update({ where: { id: row.id }, data: { lastError: pass.note(error) } });
    },
  };
  const records = rows.map((row) => ({ ...row, key: plannedKey(row.ownerScope, row.groupId, row.zoneId), objectId: row.unifiPolicyId }));
  // Only quarantine's entries, so `entryKeys` and the reason are quarantine's.
  return applyEntriesWith(provider, entries.filter((entry) => entry.slot.holder === "quarantine"), records, hooks, reason);
}
