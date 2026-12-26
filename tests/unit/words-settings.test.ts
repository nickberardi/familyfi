import { describe, expect, it } from "vitest";
import { linkParts } from "@/i18n/format";
import { tableFor } from "@/i18n/tables";
import { createWords, ENGLISH } from "@/i18n/words";
import { backupCopy, importSummaryLines } from "@/lib/backup-copy";
import { REQUEST_FIGURES, checkedAgo, diagnosticsCopy, formatLoad, formatPercent, formatUptime, requestFigure, requestFigures, requestWindow } from "@/lib/diagnostics-copy";
import {
  asksCardCopy,
  connectionStatusLabel,
  consoleTimezoneHint,
  createLoginLede,
  createLoginTitle,
  gatewayFacts,
  gatewayFormCopy,
  houseAreaCopy,
  houseRadiusChoices,
  houseWifiLine,
  householdMemberNote,
  keyState,
  keyStatusLine,
  loginFormState,
  parseHousePlace,
  pastedKeyLine,
  recoveryNote,
  removeAdminConfirm,
  removeLoginConfirm,
  routeLookupCopy,
  settingsCopy,
  settingsTab,
  settingsTabs,
} from "@/lib/settings-copy";
import {
  SYNC_FAILURE,
  SYNC_STATS,
  changeActionLabel,
  changeResultLabel,
  issueActionLabel,
  issueResultLabel,
  noMembersAttention,
  relativeSweep,
  syncCopy,
  syncLogRows,
  syncLogWhoLine,
  syncProblem,
  syncStats,
  syncStatusCard,
} from "@/lib/sync-copy";
import type { Account, GatewayDeviceHealth, ImportSummary, SyncStatus, UnifiSettings, UpdateCheck, UpdateSettings } from "@/lib/types";
import { localIntegrationBaseFromHost } from "@/lib/unifi-host";
import { checkedLine, installCopy, installCountdownLine, updateCopy, updateRunLine, updateScheduleLine } from "@/lib/update-copy";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NY = "America/New_York";
const NOW = new Date("2026-11-16T17:00:00Z");
const ODD = ["{{count}} & 50%", "$t(settings.title)"] as const;

const table = tableFor("en");
const wordsWith = (settings: Record<string, string>) => createWords("en", { ...table, settings: { ...table.settings, ...settings } });

/** What a copy object says, its functions called with `value`. */
function called(copy: Record<string, unknown>, value: unknown = "Sam"): unknown[] {
  return Object.values(copy).map((each) => (typeof each === "function" ? each(value) : each && typeof each === "object" ? called(each as Record<string, unknown>, value) : each));
}

const unifi: UnifiSettings = {
  configured: true,
  mode: "local",
  baseUrl: "https://10.1.2.1/proxy/network/integration",
  consoleId: null,
  siteId: "1",
  apiKeyMasked: "••••",
  tlsInsecure: true,
  manageAllNetworks: false,
  managedNetworkIds: [],
  networks: [],
  connectionStatus: "connected",
  connectionError: null,
};
const account = (patch: Partial<Account> = {}): Account => ({ id: "a1", username: "sam", displayName: "Sam", kind: "personal", isAdmin: true, groupId: "g1", recovery: false, ...patch });

const summary = (count: number, patch: Partial<ImportSummary> = {}): ImportSummary => ({
  exportedAt: "2026-10-09T15:00:00.000Z",
  appVersion: "0.27.0",
  counts: { groups: count, accounts: count, devices: count, rules: count, categories: count, endpoints: count },
  gateway: "kept",
  unifiKey: "missing",
  endpointsNeedingToken: ["https://a.example", "https://b.example"],
  skippedEndpoints: ["https://c.example"],
  otherInstallPolicies: true,
  databaseDump: true,
  ...patch,
});

const update = (patch: Partial<UpdateCheck> = {}): UpdateCheck => ({
  status: "ok",
  available: true,
  currentVersion: "0.5.1",
  latestVersion: "v0.6.0",
  releaseUrl: null,
  releaseNotes: null,
  checkedAt: "2026-11-16T16:00:00Z",
  lastSuccessfulAt: null,
  error: null,
  ...patch,
});
const updateSettings = (patch: Partial<UpdateSettings> = {}): UpdateSettings => ({
  updater: { configured: true },
  schedule: { enabled: true, days: [0], time: "00:00" },
  nextRunAt: "2026-11-22T05:00:00.000Z",
  lastRun: null,
  ...patch,
});
const gateway: GatewayDeviceHealth = {
  id: "d1",
  name: "Dream Machine",
  model: "UDM Pro",
  state: "ONLINE",
  gateway: true,
  reported: true,
  cpuUtilizationPct: 18.4,
  memoryUtilizationPct: 61.6,
  loadAverage1Min: 0.62,
  loadAverage5Min: 0.5,
  loadAverage15Min: null,
  uptimeSec: 1_209_600 + 7200,
  lastHeartbeatAt: null,
};

describe("Settings", () => {
  it("agrees with none, one and several, beside a name as it was typed", () => {
    const note = (deviceCount: number) => householdMemberNote({ familyRole: "adult", deviceCount }, account({ username: ODD[0] }), ENGLISH);
    expect([0, 1, 2].map(note)).toEqual([
      `Adult · admin · login ${ODD[0]} · 0 devices`,
      `Adult · admin · login ${ODD[0]} · 1 device`,
      `Adult · admin · login ${ODD[0]} · 2 devices`,
    ]);
    expect([0, 1, 2].map((count) => ENGLISH.t("settings.gatewayReachable", { version: "9.0", site: ODD[0], count }))).toEqual([
      `Reachable · Network 9.0 · site ${ODD[0]} · 0 networks`,
      // As it has always read for one.
      `Reachable · Network 9.0 · site ${ODD[0]} · 1 networks`,
      `Reachable · Network 9.0 · site ${ODD[0]} · 2 networks`,
    ]);
  });

  it("shows a name a family typed as it is", () => {
    for (const name of ODD) {
      expect(createLoginTitle({ name }, ENGLISH)).toBe(`Create login for ${name}`);
      expect(removeLoginConfirm({ username: name }, { name }, ENGLISH).message).toBe(
        `${name} is signed out and can no longer sign in, and the phones, Watches and agents acting as ${name} are removed. ${name} stays in the household.`,
      );
      expect(houseWifiLine([name, "Guest"], ENGLISH)).toBe(`${name} and Guest`);
    }
  });

  it("keeps the tabs' addresses and what a parent types the same in every language", () => {
    const other = wordsWith({ tabGateway: "Konsole" });
    expect(settingsTabs(other).map((tab) => [tab.value, tab.label])).toEqual([
      ["household", "Household"],
      ["gateway", "Konsole"],
      ["maintenance", "Maintenance"],
    ]);
    expect(settingsTab("Konsole")).toBe("household");
    expect(parseHousePlace(houseAreaCopy(other).placePlaceholder)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
  });

  it("says why an address can't be used in the language shown", () => {
    const other = wordsWith({ gatewayEnterIp: "IP eingeben.", gatewayNeedsHttps: "Nur https." });
    expect(() => localIntegrationBaseFromHost("", other)).toThrow("IP eingeben.");
    expect(() => localIntegrationBaseFromHost("http://10.1.2.1", other)).toThrow("Nur https.");
  });
});

describe("an import", () => {
  it("counts what the export holds, one entry a form", () => {
    expect([0, 1, 2].map((count) => importSummaryLines(summary(count), ENGLISH)[1])).toEqual([
      "0 groups, 0 rules, 0 devices, 0 logins, 0 DNS categories, 0 routes.",
      "1 group, 1 rule, 1 device, 1 login, 1 DNS category, 1 route.",
      "2 groups, 2 rules, 2 devices, 2 logins, 2 DNS categories, 2 routes.",
    ]);
  });
});

describe("Diagnostics", () => {
  const requests = { windowSec: 300, total: 62, errors: 1, endpoints: [] };

  it("finds the failed figure by its kind, whatever it is called", () => {
    const other = wordsWith({ diagnosticsFailedCount: "Fehler" });
    expect(requestFigure("failed", requests, other)).toEqual({ value: "1", label: "Fehler" });
    expect(requestFigures(requests, other)).toEqual(REQUEST_FIGURES.map((figure) => requestFigure(figure, requests, other)));
    expect([0, 1, 2].map((total) => requestFigure("total", { ...requests, total }, ENGLISH).label)).toEqual(["requests", "request", "requests"]);
  });

  it("writes a reading inside its sentence, and a number as the language does", () => {
    const german = createWords("de", table);
    expect(linkParts(ENGLISH.t("settings.diagnosticsLoad", { load: formatLoad(gateway, ENGLISH) }))).toEqual({ before: "Load (1/5/15 min) ", link: "0.62 / 0.50 / —", after: "" });
    expect(formatLoad(gateway, german)).toBe("0,62 / 0,50 / —");
    expect(requestFigure("perMinute", requests, german).value).toBe("12,4");
    expect(requestFigure("perMinute", { ...requests, total: 10_000 }, ENGLISH).value).toBe("2000.0");
  });
});

const sync = (over: Partial<SyncStatus> = {}): SyncStatus => ({
  revision: 4,
  connectionStatus: "ok",
  appPolicyCount: 3,
  failingCount: 0,
  issues: [],
  lastRun: { id: "r1", status: "applied", requestedRevision: 4, appliedRevision: 4, startedAt: "2026-11-16T16:50:00Z", finishedAt: "2026-11-16T16:58:00Z", error: null },
  changes: [],
  checkupProblems: 0,
  ...over,
});
const failedRun = (error: string | null) => sync({ connectionStatus: "error", failingCount: 2, lastRun: { ...sync().lastRun!, status: "failed", error } });
const waiting = (...names: string[]) => names.map((groupName, index) => ({ kind: "no_members", groupId: `g${index}`, groupName, message: "" }));

describe("Sync", () => {
  it("names one group waiting for a device, and several as it always has", () => {
    const attention = (...names: string[]) => noMembersAttention(waiting(...names), ENGLISH);
    expect(attention()).toBeNull();
    expect(attention(ODD[0])).toMatchObject({ title: `${ODD[0]} needs devices`, message: `${ODD[0]} has no devices, so its rules can’t apply yet.` });
    expect(attention(ODD[0], "Ben")).toMatchObject({ title: `${ODD[0]} and Ben need devices`, message: `${ODD[0]} and Ben have no devices, so their rules can’t apply yet.` });
    expect(attention("Ann", "Ben", "Cy")).toMatchObject({ title: "Ann and Ben and Cy need devices" });
  });

  it("knows which failure it is from the server's sentence, whatever language the card is in", () => {
    const other = wordsWith({ syncKeyTitle: "Schlüssel abgelehnt", syncKeyFix: "Neuen Schlüssel anlegen." });
    expect(syncProblem(failedRun(SYNC_FAILURE.keyRejected), other)).toMatchObject({ title: "Schlüssel abgelehnt", detail: null, fix: "Neuen Schlüssel anlegen." });
    const raw = "UniFi GET /v1/sites failed with HTTP 403: Forbidden";
    expect(syncProblem(failedRun(raw), other)).toMatchObject({ title: "Schlüssel abgelehnt", detail: raw });
  });

  it("keeps each tile's test ID when its label changes", () => {
    const other = wordsWith({ syncStatOwned: "Regeln" });
    expect(syncStats(sync(), NOW, other)[0]!.label).toBe("Regeln");
    expect(Object.values(SYNC_STATS)).toEqual(syncStats(sync(), NOW, ENGLISH).map((stat) => stat.label));
  });
});

describe("the settings area's text", () => {
  /** Everything these modules write, in the given language. */
  function everything(words = ENGLISH): unknown[] {
    const facts = [null, unifi, { ...unifi, mode: "cloud" as const, consoleId: "9", tlsInsecure: false, manageAllNetworks: true, connectionStatus: "error" as const }].map((each) => gatewayFacts(each, words).map((fact) => [fact.k, fact.mono ? "" : fact.v]));
    const members = ([null, "child", "teen", "adult"] as const).flatMap((familyRole) => [undefined, account(), account({ isAdmin: false })].map((login) => householdMemberNote({ familyRole, deviceCount: 2 }, login, words)));
    const run = (status: "requested" | "succeeded" | "unchanged" | "skipped" | "failed") => updateRunLine({ targetVersion: "0.6.0", status, requestedAt: "2026-11-16T17:00:00Z", error: null }, undefined, words);
    return [
      settingsCopy(words),
      called(gatewayFormCopy(words)),
      [true, false].flatMap((looksRight) => [true, false].map((replaces) => pastedKeyLine(looksRight, replaces, words))),
      settingsTabs(words).map((tab) => tab.label),
      facts,
      (["connected", "error", "unconfigured"] as const).map((status) => connectionStatusLabel(status, words)),
      [null, unifi, { ...unifi, connectionStatus: "error" as const }].map((each) => [keyState(each, words).label, keyStatusLine(each, words)]),
      members,
      [consoleTimezoneHint("UTC", "UTC", "UTC", words), consoleTimezoneHint(NY, "UTC", "UTC", words)],
      [recoveryNote(account(), words), createLoginTitle({ name: "Sam" }, words), createLoginLede({ name: "Sam" }, words)],
      [loginFormState("sam", "", "", words).hint, loginFormState("sam", "longenough", "", words).hint, loginFormState("sam", "longenough", "longenough", words).hint],
      [removeAdminConfirm(account(), { name: "Sam" }, words), removeLoginConfirm(account(), { name: "Sam" }, words)],
      asksCardCopy(words),
      { ...houseAreaCopy(words), placePlaceholder: "" },
      houseWifiLine([], words),
      houseRadiusChoices(250, words).map((choice) => choice.label),
      routeLookupCopy(words),
      called(updateCopy(words)),
      [null, update(), update({ status: "error" }), update({ status: "error", checkedAt: null })].map((each) => checkedLine(each, NOW.getTime(), words)),
      [installCopy("v1", false, words), installCopy("v1", true, words)],
      (["requested", "succeeded", "unchanged", "skipped", "failed"] as const).map(run),
      [installCountdownLine(NOW.toISOString(), NOW, undefined, words), installCountdownLine("2026-11-16T16:00:00Z", NOW, undefined, words)],
      [updateSettings(), updateSettings({ nextRunAt: null }), updateSettings({ updater: { configured: false } }), updateSettings({ schedule: { enabled: false, days: [0], time: "00:00" } })].map((each) => updateScheduleLine(each, NY, NOW, words)),
      backupCopy(words),
      [summary(1), summary(2, { endpointsNeedingToken: ["https://a.example"] })].map((each) => importSummaryLines(each, words)),
      syncCopy(words),
      ["pause", "resume", "extend", "allow", "unblock", "rule", "schedule", "group", "assignment", "unifi", "quarantine", "household", "account", "retry"].map((scope) => changeActionLabel(scope, words)),
      ["applied", "failed", "partial", "pending", "superseded"].map((status) => [changeResultLabel(status, words), syncStats(sync({ lastRun: { ...sync().lastRun!, status } }), NOW, words)[3]!.note]),
      ["no_members", "unresolved_zone", "missing_policy"].map((kind) => [issueActionLabel(kind, words), issueResultLabel(kind, words)]),
      [null, 0, 5, 150, 4000].map((minutes) => relativeSweep(minutes === null ? null : new Date(NOW.getTime() - minutes * 60_000).toISOString(), NOW, words)),
      [sync(), failedRun(null)].map((each) => syncStats(each, NOW, words).map((stat) => [stat.label, stat.note])),
      [failedRun(null), sync({ failingCount: 1 }), sync({ connectionStatus: "error", lastRun: null })].map((each) => syncLogRows(each, NY, words).map((row) => [row.action, row.detail, row.result])),
      syncLogRows(sync({ failingCount: 1, lastRun: null }), NY, words)[0]!.when,
      syncLogWhoLine({ who: "Sam", whoDevice: null }, words),
      [null, "Something else", ...Object.values(SYNC_FAILURE)].map((error) => ({ ...syncProblem(failedRun(error), words), detail: "" })),
      [sync({ connectionStatus: "unconfigured" }), sync(), sync({ revision: 5 }), sync({ lastRun: { ...sync().lastRun!, status: "partial" } }), failedRun(null)].map((each) => {
        const card = syncStatusCard(each, undefined, words);
        return [card.title, card.message, card.reconcile, card.settings?.label];
      }),
      syncStatusCard(sync(), { busy: true }, words).message,
      [waiting("Ann"), waiting("Ann", "Ben", "Cy")].map((each) => [noMembersAttention(each, words)!.title, noMembersAttention(each, words)!.message]),
      diagnosticsCopy(words),
      [59, 11_100, 1_300_000].map((seconds) => formatUptime(seconds, words)),
      [0, 5, 150].map((minutes) => checkedAgo(new Date(NOW.getTime() - minutes * 60_000).toISOString(), NOW, words)),
      [formatPercent(18, words), requestFigures({ windowSec: 300, total: 1, errors: 0, endpoints: [] }, words).map((figure) => figure.label), requestWindow({ windowSec: 300, total: 1, errors: 0, endpoints: [] }, words)],
    ];
  }

  it("comes from the language files, but for names and the joins between whole sentences", () => {
    expect(strings(everything(MARKED)).map(unmarked)).toEqual(strings(everything()));
    // Two whole sentences share a space, two facts a middle dot.
    const loose = strings(everything(MARKED)).filter((text) => !["", " ", " · ", " ·  · ", " ·  ·  · ", "—"].includes(outsideMarks(text)));
    expect(loose.map(outsideMarks)).toEqual([]);
  });

  it("must be told the language", () => {
    const forgotten = () => {
      // @ts-expect-error the language is required
      settingsCopy();
      // @ts-expect-error the language is required
      householdMemberNote({ familyRole: "adult", deviceCount: 1 }, undefined);
      // @ts-expect-error the language is required
      houseWifiLine([]);
      // @ts-expect-error the language is required
      houseRadiusChoices(200);
      // @ts-expect-error the language is required
      updateScheduleLine(updateSettings(), NY, NOW);
      // @ts-expect-error the language is required
      importSummaryLines(summary(1));
      // @ts-expect-error the language is required
      syncLogRows(sync(), NY);
      // @ts-expect-error the language is required
      syncProblem(sync());
      // @ts-expect-error the language is required
      relativeSweep(null, NOW);
    };
    expect(forgotten).toBeTypeOf("function");
  });
});
