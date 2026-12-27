import { ChangeStatus } from "@prisma/client";
import { messageText, readMessage } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import { CHANGE_ACTOR_INCLUDE, publicChange } from "./changes";
import { checkupProblemCount } from "./checkup";
import { prisma } from "./db";
import { deviceScope } from "./devices";
import { loadHousehold } from "./household";
import { householdFilterObjects, isWriteFailure, storedCoverage } from "./policy-coverage";
import { syncFailureCode } from "./unifi/explain";
import { networkInScope } from "./unifi/scope";

/**
 * What Sync shows: the last pass, how many policies FamilyFi owns and how many are failing, and the
 * recent changes, each with who asked for it when `withActors` is set.
 */
export async function syncStatus({ withActors = false }: { withActors?: boolean }, words: Words) {
  const household = await loadHousehold();
  const scope = deviceScope(household);
  // Every policy FamilyFi owns: pause and quarantine policies, and one per rule window. Counted, not
  // loaded: every open page and phone polls this.
  const live = { unifiPolicyId: { not: null } };
  const failing = { lastError: { not: null } };
  const [run, liveCounts, errorCounts, changeRows, coverage, checkupProblems, filterObjects] = await Promise.all([
    prisma().syncRun.findFirst({ orderBy: { startedAt: "desc" } }),
    Promise.all([prisma().appPolicy.count({ where: live }), prisma().rulePolicy.count({ where: live })]),
    Promise.all([prisma().appPolicy.count({ where: failing }), prisma().rulePolicy.count({ where: failing })]),
    prisma().changeResult.findMany({ orderBy: { updatedAt: "desc" }, take: 30, include: CHANGE_ACTOR_INCLUDE }),
    storedCoverage({ now: new Date(), deviceInScope: (networkId) => networkInScope(scope, networkId) }),
    checkupProblemCount(),
    householdFilterObjects(),
  ]);
  // The filter plugin's objects count beside the firewall policies.
  const filterLive = filterObjects.filter((object) => object.externalId !== null).length;
  const filterFailing = filterObjects.filter((object) => object.error !== null).length;
  const issues = coverage.issues.map((issue) => ({ ...issue, message: messageText(issue.message, words) }));
  const writeIssues = issues.filter(isWriteFailure);
  const policyErrors = errorCounts[0] + errorCounts[1] + filterFailing;
  const failingCount = policyErrors + writeIssues.length;
  const staleNoMembers =
    failingCount === 0 &&
    run?.status === ChangeStatus.partial &&
    issues.some((issue) => issue.kind === "no_members") &&
    Boolean(run.error);
  // Runs are recorded finished and carry their own error. A run an older version left pending (it
  // recorded one as a sweep began) shows the error that lost the connection until the next is recorded.
  const connectionError =
    run?.status === ChangeStatus.pending && household.connectionStatus === "error" ? household.connectionError : null;
  const savedError = staleNoMembers ? null : readMessage(run?.error ?? connectionError);
  const runError = staleNoMembers ? null : savedError !== null ? messageText(savedError, words) : (writeIssues[0]?.message ?? null);
  const failure = syncFailureCode(savedError);
  const runStatus = run
    ? staleNoMembers
      ? "applied"
      : failingCount && run.status === "applied"
        ? "partial"
        : run.status
    : null;
  return {
    revision: household.revision,
    connectionStatus: household.connectionStatus,
    appPolicyCount: liveCounts[0] + liveCounts[1] + filterLive,
    failingCount,
    issues,
    lastRun: run
      ? {
          id: run.id,
          status: runStatus,
          requestedRevision: run.requestedRevision,
          appliedRevision: run.appliedRevision,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
          error: runError,
          ...(failure ? { failure } : {}),
        }
      : null,
    changes: changeRows.map((change) => publicChange(change, withActors, words)),
    checkupProblems,
  };
}
