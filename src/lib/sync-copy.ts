import type { PlainKey, Words } from "@/i18n/words";
import { zonedFormat } from "./clock";
import type { SyncStatus } from "./types";

const ACTION: Record<string, PlainKey> = {
  pause: "settings.syncDidPause",
  resume: "settings.syncDidResume",
  extend: "settings.syncDidExtend",
  allow: "settings.syncDidAllow",
  block: "groups.actionBlock",
  unblock: "settings.syncDidUnblock",
  rule: "settings.syncDidRule",
  // Before household rules, a group's bedtime; kept so older history reads.
  schedule: "settings.syncDidSchedule",
  group: "settings.syncDidGroup",
  assignment: "settings.syncDidAssignment",
  unifi: "settings.syncDidUnifi",
  quarantine: "settings.syncDidQuarantine",
  household: "settings.syncDidHousehold",
  account: "settings.syncDidAccount",
  retry: "settings.syncDidRetry",
};

export function changeActionLabel(scope: string, { t }: Words): string {
  const key = ACTION[scope];
  return key ? t(key) : scope;
}

export function changeResultLabel(status: string, { t }: Words): string {
  if (status === "applied") return t("settings.syncApplied");
  if (status === "failed") return t("settings.syncFailed");
  if (status === "partial") return t("settings.syncPartial");
  if (status === "pending") return t("settings.syncPending");
  if (status === "superseded") return t("settings.syncSuperseded");
  return status;
}

export function changeResultColor(status: string): string {
  if (status === "applied") return "var(--ff-on)";
  if (status === "failed" || status === "partial") return "var(--ff-danger)";
  if (status === "pending") return "var(--ff-paused)";
  return "var(--ff-muted)";
}

/** How long ago a time was, as its largest whole unit, so a sentence can be chosen without reading another one. */
export function ageOf(iso: string, now: Date): { unit: "now" | "minutes" | "hours" | "days"; count: number } {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return { unit: "now", count: 0 };
  if (minutes < 60) return { unit: "minutes", count: minutes };
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? { unit: "hours", count: hours } : { unit: "days", count: Math.floor(hours / 24) };
}

export function relativeSweep(iso: string | null, now = new Date(), { t }: Words): string {
  if (!iso) return t("settings.syncAgeNever");
  const { unit, count } = ageOf(iso, now);
  if (unit === "now") return t("settings.syncAgeNow");
  if (unit === "minutes") return t("settings.syncAgeMinutes", { count });
  return unit === "hours" ? t("settings.syncAgeHours", { count }) : t("settings.syncAgeDays", { count });
}

export function changePolicyLabel(deviceMac: string | null): string {
  return deviceMac ? deviceMac.toUpperCase() : "—";
}

export function issueActionLabel(kind: string, { t }: Words): string {
  if (kind === "no_members") return t("settings.syncIssueNoMembers");
  if (kind === "unresolved_zone") return t("settings.syncIssueNoZone");
  return t("settings.syncIssueNoPolicy");
}

export function issueResultLabel(kind: string, { t }: Words): string {
  if (kind === "no_members") return t("settings.syncCantCreate");
  return t("settings.syncFailed");
}

export function issueResultColor(kind: string): string {
  if (kind === "no_members") return "var(--ff-paused)";
  return "var(--ff-danger)";
}

/** "A and B and C": each name joined to the ones before it. */
export function namesEach(names: string[], { t }: Words): string {
  return names.slice(1).reduce((before, name) => t("settings.namesEach", { names: before, name }), names[0] ?? "");
}

export function noMembersAttention(
  issues: Array<{ kind: string; groupId: string; groupName: string; message: string }>,
  words: Words,
): { title: string; message: string; href: string } | null {
  const { t } = words;
  const rows = issues.filter((issue) => issue.kind === "no_members");
  if (rows.length === 0) return null;
  const waiting = { count: rows.length, names: namesEach(rows.map((row) => row.groupName), words) };
  return {
    title: t("settings.statusNeedDevices", waiting),
    // The server's issue text speaks of UniFi policies; the household page says it plainly.
    message: t("settings.statusNeedDevicesBody", waiting),
    href: `/devices?assign=${rows[0]!.groupId}`,
  };
}

const LOG_WHEN: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

export function formatLogWhen(iso: string, timezone: string, words: Words): string {
  return zonedFormat(LOG_WHEN, timezone, words).format(new Date(iso));
}

/** What policies FamilyFi writes are named with, and what the log's Who says for what its own sync found. */
const FAMILYFI = "FamilyFi"; // not shown: the product name, the same in every language

/** The Sync page's words. */
export function syncCopy({ t }: Words) {
  return {
    title: t("settings.syncTitle"),
    sub: t("settings.syncSub"),
    when: t("settings.syncWhen"),
    action: t("settings.syncAction"),
    who: t("settings.syncWho"),
    result: t("settings.syncResult"),
    empty: t("settings.syncEmpty"),
    /** The ownership note, with "FamilyFi" in it set in the code font: read it with `linkParts`. */
    ownership: t("settings.syncOwnership", { prefix: FAMILYFI }),
    tryAgain: t("settings.syncTryAgain"),
    tryingAgain: t("settings.syncTryingAgain"),
  } as const;
}

export type SyncStat = { label: string; value: string; ink: string; note: string };

/**
 * When the last recorded run finished: the last time FamilyFi changed UniFi, settled a change, or a
 * pass failed. A pass that changes nothing records no run.
 */
export function lastSweepAt(sync: Pick<SyncStatus, "lastRun"> | null | undefined): string | null {
  return sync?.lastRun?.finishedAt ?? sync?.lastRun?.startedAt ?? null;
}

/** The tiles above the log, in order, by the test ID each has always had: its English label. */
export const SYNC_STATS = {
  owned: "App-owned policies", // not shown: a test ID
  touched: "Admin policies touched", // not shown: a test ID
  failing: "Failing", // not shown: a test ID
  last: "Last change", // not shown: a test ID
} as const;

const RUN_STATUS: Record<string, PlainKey> = {
  applied: "settings.syncRunApplied",
  failed: "settings.syncRunFailed",
  partial: "settings.syncRunPartial",
  pending: "settings.syncRunPending",
  superseded: "settings.syncRunSuperseded",
};

/** One tile: policies FamilyFi owns, admin policies touched, failing, or the last change. */
export function syncStat(stat: keyof typeof SYNC_STATS, sync: SyncStatus | null | undefined, now = new Date(), words: Words): SyncStat {
  const { t } = words;
  if (stat === "owned") {
    return { label: t("settings.syncStatOwned"), value: String(sync?.appPolicyCount ?? 0), ink: "var(--ff-ink)", note: t("settings.syncStatOwnedNote", { prefix: FAMILYFI }) };
  }
  if (stat === "touched") return { label: t("settings.syncStatTouched"), value: "0", ink: "var(--ff-on)", note: t("settings.syncStatTouchedNote") };
  const run = sync?.lastRun;
  if (stat === "failing") {
    const failing = sync?.failingCount ?? 0;
    const writeIssue = (sync?.issues ?? []).find((issue) => issue.kind !== "no_members");
    return {
      label: t("settings.syncStatFailing"),
      value: String(failing),
      ink: failing ? "var(--ff-danger)" : "var(--ff-on)",
      note: failing ? (writeIssue?.message ?? run?.error ?? t("settings.syncStatFailingNote")) : t("settings.syncStatFailingNone"),
    };
  }
  const status = run && RUN_STATUS[run.status];
  return {
    label: t("settings.syncStatLast"),
    value: relativeSweep(lastSweepAt(sync), now, words),
    ink: run?.status === "failed" ? "var(--ff-danger)" : "var(--ff-ink)",
    note: run ? `${status ? t(status) : run.status} · ${t("settings.syncRunRevision", { revision: run.appliedRevision ?? run.requestedRevision })}` : "",
  };
}

export function syncStats(sync: SyncStatus | null | undefined, now = new Date(), words: Words): SyncStat[] {
  return (Object.keys(SYNC_STATS) as (keyof typeof SYNC_STATS)[]).map((stat) => syncStat(stat, sync, now, words));
}

export type SyncLogRow = {
  key: string;
  when: string;
  action: string;
  /** A line under the action: an issue's or failure's message, or a change's device. */
  detail: string | null;
  detailInk: string;
  detailMono: boolean;
  /** Who acted: the adult who asked, or FamilyFi for what its own sync found; null when no longer known. */
  who: string | null;
  /** The paired device they used: the app, its Siri and Shortcuts, a Watch or an agent; null for the web. */
  whoDevice: string | null;
  result: string;
  resultInk: string;
};

/**
 * Whenever sync is flagged as needing attention, the log's first row says why, so the flag never
 * points at a log with nothing in it: a sweep that stopped or only partly applied (often with no
 * pending change to carry its error), a gateway connection in error, or policies failing to write.
 */
function flaggedRow(sync: SyncStatus | null | undefined, sweepAt: string | null, timezone: string, words: Words): SyncLogRow | null {
  if (!sync || !syncFailed(sync)) return null;
  const { t } = words;
  const run = sync.lastRun;
  const when = sweepAt ? formatLogWhen(sweepAt, timezone, words) : words.t("settings.syncNow");
  const row = (key: string, action: string, detail: string, status: "failed" | "partial"): SyncLogRow => ({
    key,
    when,
    action,
    detail,
    detailInk: "var(--ff-danger)",
    detailMono: false,
    who: FAMILYFI,
    whoDevice: null,
    result: changeResultLabel(status, words),
    resultInk: changeResultColor(status),
  });
  const failing = t("settings.syncNotWritten", { count: sync.failingCount });
  if (run && (run.status === "failed" || run.status === "partial")) {
    return row(`run-${run.id}`, changeActionLabel("retry", words), run.error ?? failing, run.status);
  }
  if (sync.connectionStatus === "error") {
    return row("connection", t("settings.syncDidReach"), run?.error ?? t("settings.syncNotReached"), "failed");
  }
  return row("failing", changeActionLabel("retry", words), failing, "failed");
}

/** Who acted, on one line under the action where the log is too narrow for its Who column. */
export function syncLogWhoLine(row: Pick<SyncLogRow, "who" | "whoDevice">, { t }: Words): string | null {
  if (!row.who) return null;
  return [t("settings.syncBy", { name: row.who }), row.whoDevice].filter(Boolean).join(" · ");
}

/** The log, as the Sync page lists it: why sync is flagged, the current issues at the last sweep, then every change, newest first. */
export function syncLogRows(sync: SyncStatus | null | undefined, timezone: string, words: Words): SyncLogRow[] {
  const sweepAt = lastSweepAt(sync);
  const flagged = flaggedRow(sync, sweepAt, timezone, words);
  const issues = (sync?.issues ?? []).map((issue): SyncLogRow => ({
    key: `issue-${issue.groupId}`,
    when: sweepAt ? formatLogWhen(sweepAt, timezone, words) : words.t("settings.syncNow"),
    action: issueActionLabel(issue.kind, words),
    detail: issue.message,
    detailInk: issueResultColor(issue.kind),
    detailMono: false,
    who: FAMILYFI,
    whoDevice: null,
    result: issueResultLabel(issue.kind, words),
    resultInk: issueResultColor(issue.kind),
  }));
  const changes = (sync?.changes ?? []).map((change): SyncLogRow => ({
    key: change.id,
    when: formatLogWhen(change.updatedAt, timezone, words),
    action: changeActionLabel(change.scope, words),
    detail: change.error || (change.deviceMac ? changePolicyLabel(change.deviceMac) : null),
    detailInk: change.error ? "var(--ff-danger)" : "var(--ff-muted)",
    detailMono: !change.error && Boolean(change.deviceMac),
    who: change.actor?.displayName ?? null,
    whoDevice: change.actor?.device?.displayName ?? null,
    result: changeResultLabel(change.status, words),
    resultInk: changeResultColor(change.status),
  }));
  return [...(flagged ? [flagged] : []), ...issues, ...changes];
}

/** Whether sync needs attention: the last sweep failed, UniFi is unreachable, or a policy is failing. */
export function syncFailed(sync: Pick<SyncStatus, "lastRun" | "connectionStatus" | "failingCount"> | null | undefined): boolean {
  return sync?.lastRun?.status === "failed" || sync?.connectionStatus === "error" || (sync?.failingCount ?? 0) > 0;
}

/**
 * Why a sync with the gateway failed, as a server that sends no `failure` says it, and any server for a
 * sync recorded before it did. Never reword one: it would no longer match.
 */
export const SYNC_FAILURE = {
  keyRejected:
    "UniFi stopped accepting FamilyFi’s API key. Create a new one in UniFi Network under Settings › Control Plane › Integrations, then paste it in FamilyFi’s web Settings, under Gateway.", // not shown: a server's sentence to match
  untrustedCertificate: "FamilyFi doesn’t trust your gateway’s certificate. Turn on Allow self-signed TLS in FamilyFi’s web Settings, under Gateway.", // not shown: a server's sentence to match
  unreachable: "FamilyFi can’t reach your gateway. Check that it’s on, and that the computer running FamilyFi is on your home network.", // not shown: a server's sentence to match
  timedOut: "Your gateway didn’t answer FamilyFi in time. Check that it’s on and not overloaded.", // not shown: a server's sentence to match
  cloudUnreachable:
    "FamilyFi can’t reach your console through UniFi’s cloud. Check that the console and the computer running FamilyFi are online.", // not shown: a server's sentence to match
  gatewayError: "UniFi Network on your gateway ran into a problem during a sync. FamilyFi tries again on the next sync.", // not shown: a server's sentence to match
} as const;

export type SyncProblem = { title: string; message: string; detail: string | null; fix: string };

/**
 * Why sync stopped, in words a parent can act on, when FamilyFi could not finish talking to the
 * gateway: the last sweep failed, or the gateway connection is in error. Write failures on single
 * policies are the Failing tile's and the log's, not this. `detail` is the run's error when it adds
 * something the card doesn't already say: a reason the server words as one of `SYNC_FAILURE`'s is
 * told by the card itself, and an older server's raw UniFi error is shown as it came.
 */
export function syncProblem(sync: Pick<SyncStatus, "lastRun" | "connectionStatus"> | null | undefined, { t }: Words): SyncProblem | null {
  const run = sync?.lastRun;
  const sweepFailed = run?.status === "failed";
  if (!sweepFailed && sync?.connectionStatus !== "error") return null;
  const error = run?.error ?? null;
  const failure = run && error ? syncFailureOf(run.failure, error) : null;
  // A reason the server already put in plain words is the card's to tell, not repeated beneath it.
  const plain = failure && (run?.failure !== undefined || SYNC_FAILURE[failure] === error);
  const detail = plain ? null : error;
  const says = failure ? PROBLEM[failure] : { title: "settings.syncOtherTitle", body: "settings.syncOtherBody", fix: "settings.syncOtherFix", retries: true } as const;
  return {
    title: t(says.title),
    message: error ? `${t(says.body)} ${t("settings.syncRulesKeep")}` : t("settings.syncNotReached"),
    detail,
    fix: says.retries ? `${t("settings.syncTriesAgain")} ${t(says.fix)}` : t(says.fix),
  };
}

type SyncFailure = keyof typeof SYNC_FAILURE;

/** What the card says for each failure; `retries` where waiting may be enough. */
const PROBLEM: Record<SyncFailure, { title: PlainKey; body: PlainKey; fix: PlainKey; retries: boolean }> = {
  untrustedCertificate: { title: "settings.syncUntrustedTitle", body: "settings.syncUntrustedBody", fix: "settings.syncUntrustedFix", retries: false },
  unreachable: { title: "settings.syncUnreachableTitle", body: "settings.syncUnreachableBody", fix: "settings.syncUnreachableFix", retries: true },
  cloudUnreachable: { title: "settings.syncCloudTitle", body: "settings.syncCloudBody", fix: "settings.syncCloudFix", retries: true },
  gatewayError: { title: "settings.syncGatewayTitle", body: "settings.syncGatewayBody", fix: "settings.syncGatewayFix", retries: true },
  timedOut: { title: "settings.syncTimedOutTitle", body: "settings.syncTimedOutBody", fix: "settings.syncTimedOutFix", retries: true },
  keyRejected: { title: "settings.syncKeyTitle", body: "settings.syncKeyBody", fix: "settings.syncKeyFix", retries: false },
};

/** `SyncStatus.lastRun.failure`. A server may add more. */
export type SyncFailureCode = "untrusted_certificate" | "unreachable" | "cloud_unreachable" | "gateway_error" | "timed_out" | "key_rejected";

const FAILURES = {
  untrusted_certificate: "untrustedCertificate",
  unreachable: "unreachable",
  cloud_unreachable: "cloudUnreachable",
  gateway_error: "gatewayError",
  timed_out: "timedOut",
  key_rejected: "keyRejected",
} as const satisfies Record<SyncFailureCode, SyncFailure>;

const isFailureCode = (code: string): code is SyncFailureCode => Object.hasOwn(FAILURES, code);

/**
 * Which failure a run's error is, or null for one the card has no words of its own for. The server says
 * in `failure`; only when it leaves that out are its English sentences read, and an older server's raw
 * UniFi error known by its ending or its status.
 */
function syncFailureOf(code: string | undefined, error: string): SyncFailure | null {
  if (code !== undefined) return isFailureCode(code) ? FAILURES[code] : null;
  const known = (Object.keys(SYNC_FAILURE) as SyncFailure[]).find((failure) => SYNC_FAILURE[failure] === error);
  if (known) return known;
  if (/\btimed out$/.test(error)) return "timedOut";
  if (/HTTP 40[13]\b/.test(error)) return "keyRejected";
  return null;
}

/** How many family groups have rules that cannot be created until they have a device: the Family badge. */
export function familyNeedsDevices(sync: Pick<SyncStatus, "issues"> | null | undefined): number {
  return (sync?.issues ?? []).filter((issue) => issue.kind === "no_members").length;
}

/**
 * The sync status card beside the navigation: what state the gateway is in, in its own words for
 * each state, and what to do about it: Sync now when a sync failed or left changes behind, or
 * Settings when no gateway is set up. `busy`, `error` and `notice` are the household store's.
 */
export function syncStatusCard(
  sync: SyncStatus | null | undefined,
  { busy = false, error = "", notice = "" }: { busy?: boolean; error?: string | null; notice?: string | null } = {},
  { t }: Words,
) {
  const failed = syncFailed(sync);
  const unconfigured = sync?.connectionStatus === "unconfigured";
  const partial = sync?.lastRun?.status === "partial";
  // In sync only once the last sweep finished and wrote the latest revision; anything newer waits.
  const current = sync?.lastRun?.status === "applied" && sync.lastRun.appliedRevision === sync.revision;
  const [title, message] = unconfigured
    ? [t("settings.statusUnconfigured"), t("settings.statusUnconfiguredBody")]
    : busy
      ? [t("settings.statusSyncing"), t("settings.statusSyncingBody")]
      : failed
        ? [t("settings.statusFailed"), sync?.lastRun?.error || t("settings.statusFailedBody")]
        : partial
          ? [t("settings.statusPartial"), t("settings.statusPartialBody")]
          : current
            ? [t("settings.statusCurrent"), t("settings.statusCurrentBody")]
            : [t("settings.statusWaiting"), t("settings.statusWaitingBody")];
  return {
    title,
    dot: unconfigured ? "var(--ff-muted)" : failed ? "var(--ff-danger)" : "var(--ff-on)",
    message: (!busy && !unconfigured && (error || notice)) || message,
    /** The gateway needs a hand: not set up, a failed sync, or one that left changes behind. */
    attention: unconfigured || failed || partial,
    showReconcile: !unconfigured && (busy || failed || partial),
    reconcile: t(busy ? "settings.statusSyncing" : "settings.statusSyncNow"),
    /** With no gateway, the way to connect one instead of Sync now. */
    settings: unconfigured ? { label: t("settings.statusOpenSettings"), href: "/settings?tab=gateway" } : null,
  };
}
