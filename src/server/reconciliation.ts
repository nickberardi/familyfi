/**
 * Keeps the gateway enforcing what the household asked for: a queue that runs one pass at a time,
 * and the pass itself, whose steps live in `reconcile/`.
 */
import { saveMessage } from "@/i18n/message";
import { recordQuietMePhones, recordRoutineChanges, recordSyncOutcome } from "./alerts/producers";
import { closeLapsedAsks } from "./asks";
import { checkupAfterSync } from "./checkup";
import { randomToken } from "./crypto";
import { prisma } from "./db";
import { expireDeviceOverrides } from "./device-overrides";
import { env } from "./env";
import { currentHouseholdId } from "./household-context";
import { countingWrites, syncClient } from "./reconcile/client";
import { recordDevices } from "./reconcile/devices";
import { syncFilterRules } from "./reconcile/filter-rules";
import { readGateway } from "./reconcile/gateway-state";
import { syncInternetPolicies } from "./reconcile/internet-policies";
import { acquireLock, holdLock, LockLostError } from "./reconcile/lock";
import { removeOrphanedPolicies } from "./reconcile/orphans";
import { pruneHistory, recordFailedRun, recordRun } from "./reconcile/outcome";
import { Failures, type Pass } from "./reconcile/pass";
import { syncRulePolicies } from "./reconcile/rule-policies";
import { connectionIdentity } from "./unifi/connection";
import { syncErrorText } from "./unifi/explain";
import { unrefTimer } from "./unref-timer";

export { setReconcileClientForTests, syncClient } from "./reconcile/client";
export { LockLostError, setReconcileLockForTests, withReconcileLock } from "./reconcile/lock";

const INTERVAL_MS = 30_000;

/**
 * One background queue per process. The route handlers and instrumentation are bundled as
 * separate copies of this module, and each copy starting its own queue let a mutation start a
 * second pump beside the timer's.
 */
const queue: { queued: boolean; pumping: boolean } = ((globalThis as { familyfiReconcileQueue?: { queued: boolean; pumping: boolean } })
  .familyfiReconcileQueue ??= { queued: false, pumping: false });
let autoReconcile = true;

export function setAutoReconcileForTests(enabled: boolean) {
  autoReconcile = enabled;
}

export function requestReconcile() {
  if (!autoReconcile) return;
  queue.queued = true;
  void pump();
}

/** Run one locked reconciliation pass. Used by integration tests. */
export async function runReconcileOnce(): Promise<boolean> {
  const owner = `${process.pid}:${randomToken(8)}`;
  return tick(owner);
}

async function pump() {
  if (queue.pumping) return;
  queue.pumping = true;
  try {
    while (queue.queued) {
      queue.queued = false;
      const owner = `${process.pid}:${randomToken(8)}`;
      try {
        const ran = await tick(owner);
        if (!ran) {
          queue.queued = true;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      } catch {
        queue.queued = true;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } finally {
    queue.pumping = false;
    if (queue.queued) void pump();
  }
}

/** Ends what has run its time: pauses, lifts, device overrides and asks. */
async function expireTimed(now: Date) {
  // A group's own pause ends: its built-in block rule is switched off, and its policies go.
  await prisma().rule.updateMany({
    where: { systemGroupId: { not: null }, enabled: true, expiresAt: { not: null, lte: now } },
    data: { enabled: false, expiresAt: null, blockedByAccountId: null, blockedByName: null, pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
  });
  await prisma().rule.updateMany({
    where: { pauseActive: true, pauseUntil: { not: null, lte: now } },
    data: { pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
  });
  await prisma().ruleGroup.updateMany({
    where: { pauseActive: true, pauseUntil: { not: null, lte: now } },
    data: { pauseActive: false, pauseUntil: null, pausedByAccountId: null, pausedByName: null },
  });
  await expireDeviceOverrides(now);
  // A child's ask nobody answered in time closes, a child's phone gone quiet is told once, and a
  // child's phone whose Screen Time routine changed is sent the change.
  await closeLapsedAsks(now);
  await recordQuietMePhones(now);
  await recordRoutineChanges(now);
}

async function tick(owner: string): Promise<boolean> {
  if (!(await acquireLock(owner))) return false;
  // Best-effort: the flag is read between gateway writes, so one already in flight still finishes.
  const lock = holdLock(owner);
  const stillHeld = () => {
    if (lock.lost()) throw new LockLostError("Another sync took over before this one finished."); // not shown: a handover is no failure
  };
  try {
  const now = new Date();
  await expireTimed(now);

  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() } });
  if (!household || household.connectionStatus === "unconfigured" || !household.unifiSiteId) return true;

  // A run is recorded only for a pass that wrote to UniFi or did not apply cleanly (recordRun), so a
  // quiet household's passes leave /sync as it was.
  const startedAt = new Date();
  let gatewayWrites = 0;
  const revision = household.revision;
  const cloud = Boolean(household.unifiConsoleId);

  try {
    const pass: Pass = {
      household,
      // Tests inject a fixture client; it gets the same ownership guard as the real one.
      client: countingWrites(syncClient(household), () => {
        gatewayWrites += 1;
      }),
      identity: connectionIdentity(household),
      siteId: household.unifiSiteId,
      revision,
      cloud,
      now,
      stillHeld,
      failures: new Failures(),
    };
    const { client, siteId, identity, failures } = pass;
    const gateway = await readGateway(pass);
    const { zones, networks, clients, networkClientIds } = gateway;
    const familyfiComputer = await recordDevices(pass, gateway);
    const { groups, devices } = await syncInternetPolicies(pass, gateway, familyfiComputer);
    const planned = await syncRulePolicies(pass, gateway, { groups, devices, familyfiComputer });
    await syncFilterRules(pass, gateway, { devices, familyfiComputer, ...planned });

    const orphanErrors = await removeOrphanedPolicies(client, siteId, identity, gateway.onGateway, gateway.fresh, stillHeld);
    failures.count += orphanErrors.length;
    for (const error of orphanErrors) failures.note(error);

    await recordRun(pass, gateway, { startedAt, gatewayWrites });
    // The checkup reads what this pass read, at most once an interval; it never fails the pass.
    stillHeld();
    await checkupAfterSync(household, client, { zones, networks, clients, networkClientIds });
    await recordSyncOutcome(true, now);
  } catch (error) {
    const message = saveMessage(syncErrorText(error, cloud));
    // Not the gateway's fault, and the pass that took over settles the pending changes: no run, so
    // Sync never shows a failure that was only a handover.
    if (error instanceof LockLostError || lock.lost()) return true;
    await recordFailedRun(message, { revision, now, startedAt });
  }
  // The pass that took over prunes; this one may no longer hold the lock.
  if (lock.lost()) return true;
  await pruneHistory(now);
  return true;
  } finally {
    await lock.release();
  }
}

export function startReconciliation() {
  env();
  requestReconcile();
  const timer = setInterval(() => requestReconcile(), INTERVAL_MS);
  unrefTimer(timer);
}
