/** Making, deleting and comparing the firewall policies FamilyFi owns, as a sync pass does. */
import { isDeepStrictEqual } from "node:util";
import { PolicyOperationIntent, Prisma } from "@prisma/client";
import { prisma } from "../db";
import type { UnifiClient } from "./client";
import { gatewayDrift } from "./drift";
import { UnifiHttpError } from "./errors";
import { reclaims } from "./lost-creates";
import type { FirewallPolicy, FirewallPolicyWrite } from "./types";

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

/** Whether the gateway's copy of a policy no longer carries `write`. */
export function differs(copy: FirewallPolicy | undefined, write: FirewallPolicyWrite): boolean {
  return copy !== undefined && gatewayDrift(copy, write).length > 0;
}

/**
 * Recorded before a policy is changed on the gateway: what it holds is unknown until the answer
 * comes, so a pass that stops in between never takes FamilyFi's own write for the console's.
 */
export function changing(existing: { desiredFingerprint: string } | undefined, fingerprint: string, revision: number) {
  return { desiredFingerprint: fingerprint, desiredRevision: revision, observedFingerprint: null, ...driftCleared(existing, fingerprint) };
}

/** How soon the same console change seen again counts as the gateway's own doing, not a person's. */
const DRIFT_REPEAT_MS = 10 * 60_000;

/** FamilyFi changed the policy itself: what the console changed before no longer compares. */
export function driftCleared(existing: { desiredFingerprint: string } | undefined, fingerprint: string) {
  return existing && existing.desiredFingerprint !== fingerprint ? { gatewayDrift: Prisma.DbNull, driftSeenAt: null } : {};
}

/**
 * Creates a policy and records the creation, which is the evidence it is ours. A create the
 * gateway refused is marked failed, so a policy it keeps refusing leaves no open operation behind;
 * one whose answer was lost stays pending until the next pass finds its policy.
 */
export async function createOwnedPolicy(
  client: UnifiClient,
  siteId: string,
  identity: string,
  write: FirewallPolicyWrite,
  fingerprint: string,
  onGateway: Set<string>,
  adopted: FirewallPolicy[],
  fresh: Set<string>,
) {
  // A lost create or a stopped pass already made this very policy: record it rather than make a second, which
  // would leave the sweep deleting the one that works if this create failed.
  const reclaimed = adopted.findIndex((policy) => reclaims(policy, write));
  if (reclaimed >= 0) {
    fresh.add(adopted[reclaimed].id);
    return adopted.splice(reclaimed, 1)[0];
  }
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
  let created: Awaited<ReturnType<UnifiClient["createPolicy"]>>;
  try {
    created = await client.createPolicy(siteId, write);
  } catch (error) {
    // Only a refusal is known to have created nothing. A lost answer, or a 5xx a proxy may have
    // sent after the gateway committed the create, stays pending.
    if (error instanceof UnifiHttpError && error.status >= 400 && error.status < 500) {
      await prisma().policyOperation.update({ where: { id: operation.id }, data: { status: "failed", payload: Prisma.DbNull } });
    }
    throw error;
  }
  onGateway.add(created.id);
  fresh.add(created.id);
  await prisma().policyOperation.update({
    where: { id: operation.id },
    data: { status: "applied", unifiPolicyId: created.id, payload: Prisma.DbNull },
  });
  return created;
}

function isNotFound(error: unknown): boolean {
  return error instanceof UnifiHttpError && error.status === 404;
}

/** A record whose policy is no longer on the gateway: there is nothing left to keep. */
export function goneFromGateway(unifiPolicyId: string | null, onGateway: Set<string>): boolean {
  return Boolean(unifiPolicyId) && !onGateway.has(unifiPolicyId!);
}

/** Deletes a policy FamilyFi owns. One already gone from the gateway counts as deleted. */
export async function deleteFromGateway(client: UnifiClient, siteId: string, policyId: string, onGateway: Set<string>) {
  if (onGateway.has(policyId)) {
    try {
      await client.deletePolicy(siteId, policyId);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }
  onGateway.delete(policyId);
}
