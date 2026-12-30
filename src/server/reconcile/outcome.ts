/** What a sync pass leaves on record: its run, the changes it settled, the connection's state and the history. */
import { ChangeStatus } from "@prisma/client";
import { saveMessage } from "@/i18n/message";
import { recordSyncOutcome } from "../alerts/producers";
import { recordDriftFindings, recordUpdateFinding } from "../checkup";
import { prisma } from "../db";
import { currentHouseholdId } from "../household-context";
import { isWriteFailure, storedCoverage } from "../policy-coverage";
import { syncErrorText } from "../unifi/explain";
import { networkInScope } from "../unifi/scope";
import type { GatewayState } from "./gateway-state";
import type { Pass } from "./pass";

// Only the latest run is ever read; a week of sync and policy-write history is kept for diagnosis.
const SYNC_HISTORY_MS = 7 * 24 * 60 * 60 * 1000;

/** Records a pass that reached the gateway, and settles the changes waiting on it. */
export async function recordRun(
  { household, identity, siteId, revision, cloud, now, stillHeld, failures }: Pass,
  { scope }: GatewayState,
  { startedAt, gatewayWrites }: { startedAt: Date; gatewayWrites: number },
) {
  const { issues } = await storedCoverage({
    now,
    deviceInScope: (networkId) => networkInScope(scope, networkId),
    policyScope: { connectionIdentity: identity, siteId },
  });
  for (const issue of issues.filter(isWriteFailure)) {
    failures.count += 1;
    failures.errors.push(issue.message);
  }

  // What this pass found changed on the console shows before its changes settle, so a client
  // waiting on one reads the note as this pass left it. It never fails the pass.
  await recordDriftFindings();
  // A newer release the hourly update check found reaches Checkup, and the phones that take
  // `update.ready`, without waiting for someone to open Checkup.
  await recordUpdateFinding().catch((error) => console.warn("The newer-release note could not be recorded:", error));

  const status = failures.count === 0 ? ChangeStatus.applied : ChangeStatus.partial;
  const runError = failures.errors.length === 0 ? undefined : saveMessage(failures.first !== undefined ? syncErrorText(failures.first, cloud) : failures.errors[0]!);
  // The pass that took over settles the pending changes against what it wrote.
  stillHeld();
  const settling = await prisma().changeResult.count({ where: { status: ChangeStatus.pending, requestedRevision: { lte: revision } } });
  const previous = await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" }, select: { status: true, appliedRevision: true } });
  // Recorded when UniFi was written to, a change waits on this pass, the household changed since the
  // last run (Sync's "in sync" compares the two revisions), it did not apply cleanly, or it is the
  // first good pass after one that did not (so Sync stops showing that one).
  const record =
    gatewayWrites > 0 ||
    settling > 0 ||
    previous?.appliedRevision !== revision ||
    status !== ChangeStatus.applied ||
    previous?.status !== ChangeStatus.applied ||
    household.connectionStatus === "error";
  const run = record
    ? await prisma().syncRun.create({
        data: { requestedRevision: revision, status, appliedRevision: revision, startedAt, finishedAt: new Date(), error: runError },
      })
    : null;
  // The pass reached the gateway, so an error left by an earlier failed pass no longer holds.
  await prisma().household.updateMany({
    where: { id: currentHouseholdId(), connectionStatus: "error" },
    data: { connectionStatus: "connected", connectionError: null },
  });
  await prisma().changeResult.updateMany({
    where: { status: ChangeStatus.pending, requestedRevision: { lte: revision } },
    data: {
      status,
      appliedRevision: revision,
      error: runError,
      syncRunId: run?.id,
    },
  });
}

/** Records a pass that failed as a whole, and fails the changes waiting on it. */
export async function recordFailedRun(message: string, { revision, now, startedAt }: { revision: number; now: Date; startedAt: Date }) {
  const run = await prisma().syncRun.create({
    data: { requestedRevision: revision, status: ChangeStatus.failed, startedAt, finishedAt: new Date(), error: message },
  });
  await prisma().household.update({
    where: { id: currentHouseholdId() },
    data: { connectionStatus: "error", connectionError: message },
  });
  await recordSyncOutcome(false, now);
  await prisma().changeResult.updateMany({
    where: { status: ChangeStatus.pending, requestedRevision: { lte: revision } },
    data: { status: ChangeStatus.failed, error: message, syncRunId: run.id },
  });
}

/** Drops the runs and policy operations that prove nothing any more. */
export async function pruneHistory(now: Date) {
  // A week of runs is kept for diagnosis, and always the newest, which Sync shows however old it is;
  // the change results they settled keep their outcome.
  const newest = await prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" }, select: { id: true } });
  await prisma().syncRun.deleteMany({
    where: { ...(newest ? { id: { not: newest.id } } : {}), startedAt: { lt: new Date(now.getTime() - SYNC_HISTORY_MS) } },
  });
  // Creates that failed or whose policy is gone prove nothing. Applied ones are the evidence the
  // ownership guard reads, and pending ones may still find their policy, so both stay.
  await prisma().policyOperation.deleteMany({
    where: { status: { in: ["failed", "removed"] }, updatedAt: { lt: new Date(now.getTime() - SYNC_HISTORY_MS) } },
  });
}
