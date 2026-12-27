import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  changeActionLabel,
  changeResultLabel,
  familyNeedsDevices,
  relativeSweep,
  issueActionLabel,
  issueResultLabel,
  noMembersAttention,
  syncFailed,
  syncLogRows,
  syncLogWhoLine,
  SYNC_FAILURE,
  syncProblem,
  syncStats,
  syncStatusCard,
} from "@/lib/sync-copy";
import type { SyncStatus } from "@/lib/types";

const sync = (over: Partial<SyncStatus> = {}): SyncStatus => ({
  revision: 4,
  connectionStatus: "ok",
  appPolicyCount: 3,
  failingCount: 0,
  issues: [],
  lastRun: { id: "r1", status: "applied", requestedRevision: 4, appliedRevision: 4, startedAt: "2026-09-14T19:50:00Z", finishedAt: "2026-09-14T19:58:00Z", error: null },
  changes: [],
  checkupProblems: 0,
  ...over,
});

describe("sync copy", () => {
  it("maps change scopes to parent-facing actions", () => {
    expect(changeActionLabel("pause", ENGLISH)).toBe("Pause all internet");
    expect(changeActionLabel("allow", ENGLISH)).toBe("Allow internet");
    expect(changeActionLabel("block", ENGLISH)).toBe("Block");
    expect(changeActionLabel("rule", ENGLISH)).toBe("Update rule");
    expect(changeActionLabel("schedule", ENGLISH)).toBe("Update schedule");
    expect(changeActionLabel("retry", ENGLISH)).toBe("Reconcile sweep");
    expect(changeActionLabel("assignment", ENGLISH)).toBe("Assign device");
  });

  it("points no-devices attention at assigning devices, not sync", () => {
    expect(
      noMembersAttention([
        {
          kind: "no_members",
          groupId: "betsy",
          groupName: "Betsy",
          message: "Betsy has no assigned devices, so its UniFi policies cannot be created.",
        },
      ], ENGLISH),
    ).toEqual({
      title: "Betsy needs devices",
      message: "Betsy has no devices, so its rules can’t apply yet.",
      href: "/devices?assign=betsy",
    });
    expect(issueActionLabel("no_members", ENGLISH)).toBe("Needs assigned devices");
    expect(issueResultLabel("no_members", ENGLISH)).toBe("Can't create");
    expect(issueResultLabel("missing_policy", ENGLISH)).toBe("Failed");
  });

  it("labels results without claiming back online", () => {
    expect(changeResultLabel("applied", ENGLISH)).toBe("Applied");
    expect(changeResultLabel("failed", ENGLISH)).toBe("Failed");
  });

  it("summarizes last sweep age", () => {
    const now = new Date("2026-09-14T20:00:00Z");
    expect(relativeSweep("2026-09-14T19:58:00Z", now, ENGLISH)).toBe("2m");
    expect(relativeSweep(null, now, ENGLISH)).toBe("Never");
  });

  it("fills the four tiles from the sync status", () => {
    const now = new Date("2026-09-14T20:00:00Z");
    expect(syncStats(sync(), now, ENGLISH)).toEqual([
      { label: "App-owned policies", value: "3", ink: "var(--ff-ink)", note: "named FamilyFi …" },
      { label: "Admin policies touched", value: "0", ink: "var(--ff-on)", note: "never modified or reordered" },
      { label: "Failing", value: "0", ink: "var(--ff-on)", note: "nothing queued" },
      { label: "Last change", value: "2m", ink: "var(--ff-ink)", note: "applied · revision 4" },
    ]);
    const failing = syncStats(
      sync({
        failingCount: 2,
        lastRun: null,
        issues: [
          { kind: "no_members", groupId: "g1", groupName: "A child", message: "needs a device" },
          { kind: "missing_policy", groupId: "g2", groupName: "A teen", message: "UniFi refused the policy" },
        ],
      }),
      now,
        ENGLISH,
      );
    expect(failing[2]).toEqual({ label: "Failing", value: "2", ink: "var(--ff-danger)", note: "UniFi refused the policy" });
    expect(failing[3]).toMatchObject({ value: "Never", note: "" });
    expect(syncStats(null, now, ENGLISH)[0]!.value).toBe("0");
  });

  it("lists current issues, then changes, as the log reads them", () => {
    const rows = syncLogRows(
      sync({
        issues: [{ kind: "no_members", groupId: "g1", groupName: "A child", message: "needs a device" }],
        changes: [
          { id: "c1", revision: 4, appliedRevision: 4, status: "applied", scope: "assignment", deviceMac: "02:00:00:00:00:0a", error: null, updatedAt: "2026-09-14T19:58:00Z" },
          { id: "c2", revision: 3, appliedRevision: null, status: "failed", scope: "pause", deviceMac: null, error: "UniFi timed out", updatedAt: "2026-09-14T19:40:00Z" },
          { id: "c3", revision: 2, appliedRevision: 2, status: "superseded", scope: "household", deviceMac: null, error: null, updatedAt: "2026-09-14T19:30:00Z" },
        ],
      }),
      "UTC",
        ENGLISH,
      );
    expect(rows.map((row) => [row.key, row.action, row.detail, row.detailMono, row.result])).toEqual([
      ["issue-g1", "Needs assigned devices", "needs a device", false, "Can't create"],
      ["c1", "Assign device", "02:00:00:00:00:0A", true, "Applied"],
      ["c2", "Pause all internet", "UniFi timed out", false, "Failed"],
      ["c3", "Update household", null, false, "Superseded"],
    ]);
    expect(rows[0]!.when).toBe("Sep 14, 7:58 PM");
    expect(rows[2]!.detailInk).toBe("var(--ff-danger)");
    expect(syncLogRows(sync({ lastRun: null, issues: [{ kind: "missing_policy", groupId: "g2", groupName: "A teen", message: "m" }] }), "UTC", ENGLISH)[0]!.when).toBe("Now");
    expect(syncLogRows(null, "UTC", ENGLISH)).toEqual([]);
  });

  it("says who acted: the adult, the paired device they used, or FamilyFi for what its sync found", () => {
    const base = { revision: 4, appliedRevision: 4, status: "applied" as const, scope: "rule", deviceMac: null, error: null, updatedAt: "2026-09-14T19:58:00Z" };
    const rows = syncLogRows(
      sync({
        issues: [{ kind: "no_members", groupId: "g1", groupName: "A child", message: "needs a device" }],
        changes: [
          { ...base, id: "web", actor: { displayName: "Nick" } },
          { ...base, id: "siri", scope: "pause", actor: { displayName: "Nick", device: { displayName: "Siri and Shortcuts on Nick's iPhone" } } },
          { ...base, id: "watch", scope: "extend", actor: { displayName: "Sam", device: { displayName: "Apple Watch" } } },
          // An account removed since, or a server before API 1.5.0.
          { ...base, id: "gone" },
        ],
      }),
      "UTC",
        ENGLISH,
      );
    expect(rows.map((row) => [row.key, row.who, row.whoDevice, syncLogWhoLine(row, ENGLISH)])).toEqual([
      ["issue-g1", "FamilyFi", null, "By FamilyFi"],
      ["web", "Nick", null, "By Nick"],
      ["siri", "Nick", "Siri and Shortcuts on Nick's iPhone", "By Nick · Siri and Shortcuts on Nick's iPhone"],
      ["watch", "Sam", "Apple Watch", "By Sam · Apple Watch"],
      ["gone", null, null, null],
    ]);
    const flagged = syncLogRows(sync({ lastRun: { ...sync().lastRun!, status: "failed", error: "timed out" } }), "UTC", ENGLISH)[0]!;
    expect([flagged.who, flagged.whoDevice]).toEqual(["FamilyFi", null]);
  });

  it("lists a failed sweep first, since no change row may carry its error", () => {
    const timeout = "UniFi GET /v1/sites/s1/firewall/zones?offset=0&limit=200 timed out";
    const rows = syncLogRows(sync({ lastRun: { ...sync().lastRun!, status: "failed", error: timeout } }), "UTC", ENGLISH);
    expect(rows.map((row) => [row.key, row.action, row.detail, row.result, row.resultInk])).toEqual([
      ["run-r1", "Reconcile sweep", timeout, "Failed", "var(--ff-danger)"],
    ]);
    expect(rows[0]!.when).toBe("Sep 14, 7:58 PM");
    const now = new Date("2026-09-14T20:00:00Z");
    expect(syncStats(sync({ lastRun: { ...sync().lastRun!, status: "failed", error: timeout } }), now, ENGLISH)[3]).toMatchObject({ ink: "var(--ff-danger)" });
  });

  it("never flags sync without a log row saying why", () => {
    const run = sync().lastRun!;
    const flaggedStates: SyncStatus[] = [
      sync({ lastRun: { ...run, status: "failed", error: "UniFi GET /v1/sites timed out" } }),
      sync({ connectionStatus: "error" }),
      sync({ connectionStatus: "error", lastRun: { ...run, status: "pending", finishedAt: null } }),
      sync({ connectionStatus: "error", lastRun: null }),
      sync({ failingCount: 1, lastRun: { ...run, status: "partial", error: "UniFi refused the policy" } }),
      sync({ failingCount: 2, lastRun: { ...run, status: "partial", error: null } }),
      sync({ failingCount: 1, lastRun: { ...run, status: "pending", finishedAt: null } }),
      sync({ failingCount: 1, lastRun: null }),
    ];
    for (const state of flaggedStates) {
      expect(syncFailed(state)).toBe(true);
      const first = syncLogRows(state, "UTC", ENGLISH)[0];
      expect(first, JSON.stringify(state)).toBeDefined();
      expect(first!.resultInk).toBe("var(--ff-danger)");
      expect(first!.detail).toBeTruthy();
    }
    expect(syncLogRows(sync({ failingCount: 2, lastRun: { ...run, status: "partial", error: null } }), "UTC", ENGLISH)[0]).toMatchObject({
      action: "Reconcile sweep",
      detail: "2 policies couldn't be written to UniFi.",
      result: "Partial",
    });
    expect(syncLogRows(sync({ connectionStatus: "error", lastRun: null }), "UTC", ENGLISH)[0]).toMatchObject({ key: "connection", action: "Reach UniFi", result: "Failed" });
    expect(syncLogRows(sync(), "UTC", ENGLISH)).toEqual([]);
  });

  it("explains why sync stopped and what to do about it", () => {
    const failed = (error: string | null) => sync({ connectionStatus: "error", lastRun: { ...sync().lastRun!, status: "failed", error } });
    expect(syncProblem(sync(), ENGLISH)).toBeNull();
    expect(syncProblem(sync({ failingCount: 2 }), ENGLISH)).toBeNull();
    expect(syncProblem(null, ENGLISH)).toBeNull();
    const timeout = "UniFi GET /v1/sites/s1/firewall/zones?offset=0&limit=200 timed out";
    expect(syncProblem(failed(timeout), ENGLISH)).toMatchObject({ title: "UniFi isn't answering", detail: timeout });
    expect(syncProblem(failed(timeout), ENGLISH)!.fix).toMatch(/every 30 seconds/);
    expect(syncProblem(failed("UniFi GET /v1/sites failed with HTTP 401: Unauthorized"), ENGLISH)).toMatchObject({ title: "UniFi refused the API key" });
    // The server's own words for a failed sync: the card tells which failure, and doesn't repeat them.
    expect(syncProblem(failed(SYNC_FAILURE.keyRejected), ENGLISH)).toMatchObject({ title: "UniFi refused the API key", detail: null });
    expect(syncProblem(failed(SYNC_FAILURE.unreachable), ENGLISH)).toMatchObject({ title: "FamilyFi can't reach the gateway", detail: null });
    expect(syncProblem(failed(SYNC_FAILURE.untrustedCertificate), ENGLISH)).toMatchObject({ title: "FamilyFi doesn't trust the gateway", detail: null });
    expect(syncProblem(failed(SYNC_FAILURE.gatewayError), ENGLISH)).toMatchObject({ title: "UniFi ran into a problem", detail: null });
    expect(syncProblem(failed(SYNC_FAILURE.timedOut), ENGLISH)).toMatchObject({ title: "UniFi isn't answering", detail: null });
    expect(syncProblem(failed(SYNC_FAILURE.cloudUnreachable), ENGLISH)).toMatchObject({ title: "FamilyFi can't reach the console", detail: null });
    expect(syncProblem(failed("No External/WAN firewall zone was found."), ENGLISH)).toMatchObject({
      title: "Sync couldn't reach UniFi",
      detail: "No External/WAN firewall zone was found.",
    });
    // The connection is in error while the next sweep runs: the lost connection's error still explains it.
    expect(syncProblem(sync({ connectionStatus: "error", lastRun: { ...sync().lastRun!, status: "pending", error: timeout } }), ENGLISH)).toMatchObject({
      title: "UniFi isn't answering",
      detail: timeout,
    });
    expect(syncProblem(sync({ connectionStatus: "error", lastRun: null }), ENGLISH)).toMatchObject({ title: "Sync couldn't reach UniFi", detail: null });
  });

  it("goes by the server's code for the failure, whatever language its words are in", () => {
    const failed = (failure: string | undefined, error: string) => sync({ connectionStatus: "error", lastRun: { ...sync().lastRun!, status: "failed", error, ...(failure ? { failure } : {}) } });
    const german = "UniFi nimmt den Schlüssel nicht mehr an.";
    for (const [failure, title] of [
      ["untrusted_certificate", "FamilyFi doesn't trust the gateway"],
      ["unreachable", "FamilyFi can't reach the gateway"],
      ["cloud_unreachable", "FamilyFi can't reach the console"],
      ["gateway_error", "UniFi ran into a problem"],
      ["timed_out", "UniFi isn't answering"],
      ["key_rejected", "UniFi refused the API key"],
    ]) {
      expect(syncProblem(failed(failure, german), ENGLISH), failure).toMatchObject({ title, detail: null });
    }
    // Without one, only the English sentences are known.
    expect(syncProblem(failed(undefined, german), ENGLISH)).toMatchObject({ title: "Sync couldn't reach UniFi", detail: german });
    // A later server's code gets the general card, with the server's words beneath it.
    for (const later of ["quota_reached", "constructor"]) expect(syncProblem(failed(later, SYNC_FAILURE.timedOut), ENGLISH)).toMatchObject({ title: "Sync couldn't reach UniFi", detail: SYNC_FAILURE.timedOut });
  });

  it("says when sync needs attention, and counts groups waiting for a device", () => {
    expect(syncFailed(sync())).toBe(false);
    expect(syncFailed(sync({ failingCount: 1 }))).toBe(true);
    expect(syncFailed(sync({ connectionStatus: "error" }))).toBe(true);
    expect(syncFailed(null)).toBe(false);
    expect(familyNeedsDevices(sync({ issues: [{ kind: "no_members", groupId: "g1", groupName: "A", message: "" }, { kind: "missing_policy", groupId: "g2", groupName: "B", message: "" }] }))).toBe(1);
    expect(familyNeedsDevices(null)).toBe(0);
  });

  it("titles the status card and offers Sync now only when it helps", () => {
    expect(syncStatusCard(sync(), undefined, ENGLISH)).toEqual({
      title: "Gateway in sync",
      dot: "var(--ff-on)",
      message: "Your gateway has every change.",
      attention: false,
      showReconcile: false,
      reconcile: "Sync now",
      settings: null,
    });
    // Each state says its own thing; none borrows "every change" from another.
    const failed = sync({ lastRun: { ...sync().lastRun!, status: "failed", error: "UniFi unreachable" } });
    expect(syncStatusCard(failed, undefined, ENGLISH)).toMatchObject({ title: "Sync needs attention", dot: "var(--ff-danger)", message: "UniFi unreachable", attention: true, showReconcile: true });
    expect(syncStatusCard(sync({ connectionStatus: "error", lastRun: { ...sync().lastRun!, status: "failed", error: null } }), undefined, ENGLISH).message).toBe(
      "The last sync didn’t finish. Sync shows why.",
    );
    expect(syncStatusCard(sync({ connectionStatus: "unconfigured" }), undefined, ENGLISH)).toMatchObject({
      title: "Gateway not connected",
      message: "Connect your gateway in Settings.",
      dot: "var(--ff-muted)",
      attention: true,
      showReconcile: false,
      settings: { label: "Open Settings", href: "/settings?tab=gateway" },
    });
    expect(syncStatusCard(sync({ lastRun: { ...sync().lastRun!, status: "partial" } }), undefined, ENGLISH)).toMatchObject({
      title: "Partial apply",
      message: "Some changes didn’t reach your gateway. Sync shows which.",
      showReconcile: true,
    });
    expect(syncStatusCard(sync({ revision: 5 }), undefined, ENGLISH)).toMatchObject({ title: "Waiting to sync", message: "Changes go to your gateway at the next sync.", attention: false });
    expect(syncStatusCard(null, undefined, ENGLISH)).toMatchObject({ title: "Waiting to sync", attention: false });
    expect(syncStatusCard(sync(), { busy: true }, ENGLISH)).toMatchObject({ title: "Syncing…", message: "Sending changes to your gateway…", showReconcile: true, reconcile: "Syncing…" });
    expect(syncStatusCard(failed, { error: "Saving failed" }, ENGLISH).message).toBe("Saving failed");
    expect(syncStatusCard(sync(), { notice: "Saved." }, ENGLISH).message).toBe("Saved.");
  });
});
