import { describe, expect, it } from "vitest";
import { linkParts } from "@/i18n/format";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords } from "@/i18n/words";
import { backupCopy, importSummaryLines } from "@/lib/backup-copy";
import {
  CHECKUP_CHECKS,
  checkupCopy,
  checkupMessage,
  checkupPageCopy,
  checkupSummary,
  driftRows,
  gatewayDriftFindings,
  leftoverCopyNote,
  leftoverPolicyLine,
  leftoverRemovalNotice,
  outsideDnsNote,
  privateAddressCopy,
  protectionLine,
  protectionTitle,
  type CheckupCheck,
  type CheckupDetails,
  type CheckupDrift,
  type CheckupFinding,
  type CheckupState,
} from "@/lib/checkup";
import { REQUEST_FIGURES, checkedAgo, diagnosticsCopy, formatLoad, formatPercent, formatUptime, requestFigure, requestFigures } from "@/lib/diagnostics-copy";
import { FILTER_PLUGIN_NAMES, filterPluginCopy, filterSwitchCopy } from "@/lib/filter-plugin-copy";
import { ruleEditorCopy } from "@/lib/rule-editor";
import {
  asksCardCopy,
  connectionStatusLabel,
  consoleTimezoneHint,
  createLoginLede,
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
import { categoryCheckLine, enabledNoteText, resolverScheduleLine, sourceNoteText, verdictStyle, type UpstreamCheckRow } from "@/lib/upstream";
import { categoriesCopy, deleteCategoryCopy } from "@/lib/upstream-writes";
import { checkedLine, installCopy, installCountdownLine, updateCopy, updateRunLine, updateScheduleLine } from "@/lib/update-copy";
import { websites } from "../helpers/filter-values";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NY = "America/New_York";
const NOW = new Date("2026-11-16T17:00:00Z");
const ODD = ["{{count}} & 50%", "$t(settings.title)"] as const;

const table = tableFor("en");
const wordsWith = (settings: Record<string, string>) => createWords("en", { ...table, settings: { ...table.settings, ...settings } });

/** What a copy object says, its functions called with `value`. */
function called(copy: Record<string, unknown>, value: unknown = "Sam"): unknown[] {
  return Object.values(copy).map((each) => (typeof each === "function" ? each(value, value) : each && typeof each === "object" ? called(each as Record<string, unknown>, value) : each));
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
      expect(ENGLISH.t("settings.loginCreateTitle", { name })).toBe(`Create login for ${name}`);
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
    expect(parseHousePlace(houseAreaCopy(other).placePlaceholder, other)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
  });

  it("says why an address can't be used in the language shown", () => {
    const other = wordsWith({ gatewayEnterIp: "IP eingeben.", gatewayNeedsHttps: "Nur https." });
    expect(() => localIntegrationBaseFromHost("", other)).toThrow("IP eingeben.");
    expect(() => localIntegrationBaseFromHost("http://10.1.2.1", other)).toThrow("Nur https.");
  });
});

/** Every summary of the switch page: total rules, how many change, and how many then filter nothing. */
const SUMMARIES = [0, 1, 2, 3].flatMap((total) =>
  Array.from({ length: total + 1 }, (_, changed) => changed).flatMap((changed) => Array.from({ length: changed + 1 }, (_, nothing) => [total, changed, nothing] as const)),
);

describe("Content filtering", () => {
  const { rulesSub, notOffered } = filterSwitchCopy(ENGLISH);

  it("sums up the switch with none, one and several rules, each form a whole entry", () => {
    const service = FILTER_PLUGIN_NAMES.unifi;
    expect(SUMMARIES.map(([total, changed, nothing]) => rulesSub(total, changed, nothing, service))).toEqual([
      "You have no filter rules yet.",
      "Your rule carries over as it is, and no group goes unfiltered.",
      "Your rule changes, and no group goes unfiltered.",
      "Your rule changes. It filters nothing on UniFi Network until you change it.",
      "All 2 rules carry over as they are, and no group goes unfiltered.",
      "1 of 2 rules carry over as they are, and no group goes unfiltered.",
      "1 of 2 rules carry over as they are. 1 rule filters nothing on UniFi Network until you change it.",
      "All 2 rules change, and no group goes unfiltered.",
      "All 2 rules change. 1 rule filters nothing on UniFi Network until you change it.",
      "All 2 rules change. 2 rules filter nothing on UniFi Network until you change them.",
      "All 3 rules carry over as they are, and no group goes unfiltered.",
      "2 of 3 rules carry over as they are, and no group goes unfiltered.",
      "2 of 3 rules carry over as they are. 1 rule filters nothing on UniFi Network until you change it.",
      "1 of 3 rules carry over as they are, and no group goes unfiltered.",
      "1 of 3 rules carry over as they are. 1 rule filters nothing on UniFi Network until you change it.",
      "1 of 3 rules carry over as they are. 2 rules filter nothing on UniFi Network until you change them.",
      "All 3 rules change, and no group goes unfiltered.",
      "All 3 rules change. 1 rule filters nothing on UniFi Network until you change it.",
      "All 3 rules change. 2 rules filter nothing on UniFi Network until you change them.",
      "All 3 rules change. 3 rules filter nothing on UniFi Network until you change them.",
    ]);
  });

  it("shows what a service doesn't offer as it is named, and calls its own list what the rule form calls it", () => {
    for (const name of ODD) expect(notOffered("UniFi Network", name)).toBe(`${name}: not offered by UniFi Network. Kept on the rule, not filtered.`);
    expect(filterSwitchCopy(ENGLISH).changes).toBe(`${ruleEditorCopy(ENGLISH).writes.title}:`);
  });

  it("keeps a service's own name in every language", () => {
    expect(filterPluginCopy(wordsWith({ filterServiceSwitchTo: "Zu {{service}} wechseln" })).switchTo(FILTER_PLUGIN_NAMES.cybersecure)).toBe("Zu CyberSecure wechseln");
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
    // 21 in an hour is 0.35 a minute, which has always rounded down.
    expect(requestFigure("perMinute", { ...requests, total: 21, windowSec: 3600 }, ENGLISH).value).toBe("0.3");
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

const drift = (patch: Partial<CheckupDrift> = {}): CheckupDrift => ({
  rule: { id: "r1", name: "Bedtime" },
  changes: [
    { field: "switch", familyfi: true, gateway: false },
    { field: "devices", familyfi: ["A", "B", "C", "D", "E"], gateway: ["A", "F"] },
    { field: "devices", familyfi: ["A"], gateway: [] },
    { field: "schedule", familyfi: "always", gateway: "different" },
    { field: "name", familyfi: "Bedtime", gateway: "Bed" },
    { field: "other" },
  ],
  seenAt: "2026-11-16T16:00:00Z",
  putBack: false,
  ...patch,
});
const phone = (reason: "unmatched" | "other_group" | "private", patch = {}): CheckupDetails => ({
  devices: reason === "unmatched" ? [] : [{ mac: "a", name: "iPad" }],
  phone: { id: "p1", name: "Sam’s iPad", person: { id: "g1", name: "Sam" }, reason, ...patch },
});
const twoDevices = [{ mac: "a", name: "Den", wired: true }, { mac: "b", name: "Bath", wired: false }];
const twoNetworks = [{ id: "n1", name: "Guest", clientCount: 1, dnsServers: ["10.1.2.3"] }, { id: "n2", name: "Work", clientCount: 2, dnsServers: [] }];
const twoWifis = [{ id: "w1", name: "Home", settings: ["multicast_to_unicast", "client_isolation"] }, { id: "w2", name: "Old", settings: ["no_2_4_ghz", "wpa3_only"] }];
const policy = (patch = {}) => ({ id: "x", name: "FamilyFi Old", enabled: true, blocks: true, what: "internet" as const, devices: 2, scheduled: true, ...patch });

/** Details for each check, in each of the forms its words take. */
const DETAILS: Record<CheckupCheck, CheckupDetails[]> = {
  leftover_policies: [{ policies: [policy()] }, { policies: [policy(), policy()] }],
  gateway_drift: [{ drift: drift() }, { drift: drift({ putBack: true }) }, { drift: drift({ group: { id: "g1", name: "Sam", kind: "family" } }) }, { drift: drift({ rule: { id: "quarantine", name: "Quarantine" } }) }],
  sonos_mixed: [{ devices: twoDevices }, { devices: [...twoDevices, ...twoDevices] }],
  private_addresses: [{ devices: twoDevices.slice(1) }, { devices: twoDevices }],
  wifi_multicast: [{ wifis: twoWifis }],
  sonos_mdns: [{ devices: twoDevices.slice(1), networks: twoNetworks }, { devices: twoDevices, networks: twoNetworks }],
  casting_mdns: [{ devices: twoDevices.slice(1), networks: twoNetworks }, { devices: twoDevices, networks: twoNetworks }],
  dns_override: [{ networks: twoNetworks.slice(0, 1) }],
  smart_home_wifi: [{ wifis: twoWifis.slice(1) }, {}],
  unmanaged_networks: [{ networks: twoNetworks.slice(0, 1) }, { networks: twoNetworks }],
  update_tag: [{ updateTag: "nxt" }],
  update_available: [{ currentVersion: "0.5.1", latestVersion: "0.6.0" }],
  familyfi_computer: [{ rules: [{ id: "r1", name: "Bedtime" }], networks: twoNetworks, devices: twoDevices }],
  me_phone_network: [phone("unmatched"), phone("private"), phone("other_group"), phone("other_group", { group: { id: "g2", name: "TV" } })],
  home_port: [{ homePort: "10.1.2.3:7003" }],
};
const everyFinding = CHECKUP_CHECKS.flatMap((check) => DETAILS[check].map((details) => ({ check, details })));
const finding = (check: CheckupCheck, kind: CheckupFinding["kind"], details: CheckupDetails = {}): CheckupFinding => ({
  id: check,
  check,
  kind,
  details,
  message: checkupMessage({ check, details }, ENGLISH),
  firstSeenAt: "2026-11-16T16:00:00Z",
  lastSeenAt: "2026-11-16T16:00:00Z",
  dismissed: false,
});
const checkup = (patch: Partial<CheckupState> = {}): CheckupState => ({ ranAt: "2026-11-16T16:56:00Z", error: null, passed: [], findings: [], ...patch });

describe("Checkup", () => {
  it("writes a finding from its check and details, whatever sentence the server sent", () => {
    const other = wordsWith({ checkupTagTitle: "Unbekannte Einstellung", checkupTagSeen: "„{{tag}}“ kennt FamilyFi nicht." });
    const sent = finding("update_tag", "problem", { updateTag: "nxt" });
    expect(sent.message.text).toBe("FamilyFi can’t follow your update setting");
    expect(checkupCopy(sent, other)).toMatchObject({ title: "Unbekannte Einstellung", seen: "„nxt“ kennt FamilyFi nicht." });
  });

  it("agrees with none, one and several, beside a name as it was typed", () => {
    const seen = (clientCount: number) => checkupCopy({ check: "unmanaged_networks", details: { networks: [{ id: "n", name: ODD[0], clientCount }] } }, ENGLISH).seen;
    expect([0, 1, 2].map(seen)).toEqual([
      `0 devices on ${ODD[0]} get no rules or quarantine.`,
      // As it has always read for one.
      `1 device on ${ODD[0]} get no rules or quarantine.`,
      `2 devices on ${ODD[0]} get no rules or quarantine.`,
    ]);
    expect([0, 1, 2].map((devices) => leftoverPolicyLine(policy({ devices }), ENGLISH))).toEqual([
      "Blocks all internet for 0 devices, on a schedule",
      "Blocks all internet for 1 device, on a schedule",
      "Blocks all internet for 2 devices, on a schedule",
    ]);
    expect([1, 2].map((count) => leftoverRemovalNotice({ removed: [], skipped: Array(count).fill("a"), failed: [] }, ENGLISH))).toEqual([
      "1 policy was left alone because it changed since the last check.",
      "2 policies were left alone because they changed since the last check.",
    ]);
  });

  it("tells the language how many settings or servers a sentence names", () => {
    const other = wordsWith({
      checkupMulticastSeen_one: "{{wifi}}: {{settings}} ist an.",
      checkupMulticastSeen_other: "{{wifi}}: {{settings}} sind an.",
      checkupDnsWhy_one: "{{servers}} ist",
      checkupDnsWhy_other: "{{servers}} sind",
    });
    const seen = (...settings: string[]) => checkupCopy({ check: "wifi_multicast", details: { wifis: [{ id: "w", name: "Home", settings }] } }, other).seen;
    expect([seen("client_isolation"), seen("multicast_to_unicast", "client_isolation")]).toEqual(["Home: Client Device Isolation ist an.", "Home: Multicast to Unicast and Client Device Isolation sind an."]);
    const why = (...dnsServers: string[]) => checkupCopy({ check: "dns_override", details: { networks: [{ id: "n", name: "LAN", dnsServers }] } }, other).why;
    expect([why("10.1.2.3"), why("10.1.2.3", "10.1.2.4")]).toEqual(["10.1.2.3 ist", "10.1.2.3 and 10.1.2.4 sind"]);
  });

  it("starts a sentence about an unnamed Wi-Fi as it always has", () => {
    expect(checkupCopy({ check: "smart_home_wifi", details: { wifis: [] } }, ENGLISH)).toMatchObject({
      title: "A Wi-Fi may not work for smart-home devices",
      seen: "It has Things devices on it, with .",
      fix: ["UniFi Network → Settings → WiFi → the Wi-Fi → turn on 2.4 GHz, or use WPA2/WPA3."],
    });
  });

  it("saves findings in one order, whoever reads them", () => {
    // Swedish sorts Å and Ä after Z; what is saved always sorts as English does.
    const names = ["Zoe", "Åsa", "Ben", "Ärla"].map((name, index) => ({ ...drift({ rule: { id: `r${index}`, name } }) }));
    expect(gatewayDriftFindings(names).map((each) => each.details.drift!.rule.name)).toEqual(["Ärla", "Åsa", "Ben", "Zoe"]);
  });

  it("gives a line to copy into a file as it is in every language", () => {
    const other = wordsWith({ checkupPortPorts: "Unter ports: {{line}}" });
    expect(checkupCopy({ check: "home_port", details: { homePort: "10.1.2.3:7003" } }, other).fix[1]).toBe('Unter ports: - "${FAMILYFI_HOME_PORT:-7003}:${FAMILYFI_HOME_PORT:-7003}"');
  });
});

const categoryCheck = (patch: Partial<UpstreamCheckRow> = {}): UpstreamCheckRow => ({
  verdict: "partial",
  blockedCount: 1,
  totalCount: 2,
  checkedAt: "2026-11-16T16:55:00Z",
  error: null,
  groupId: null,
  results: [],
  source: "doh",
  ...patch,
});
const servers = [1, 2].map((id) => ({ address: `10.1.2.${id}`, verdict: "open" as const, error: null }));

describe("Categories", () => {
  it("shows a category's name as the server sent it, in any sentence", () => {
    const { detail } = categoriesCopy(ENGLISH);
    for (const label of ["Adult", ...ODD]) {
      expect(detail.removeMessage({ block: "on", source: "seed" }, label)).toBe(`Rules that block ${label} stop blocking it, and Checkup stops looking it up until you restore it.`);
      expect(deleteCategoryCopy({ label }, ENGLISH).title).toBe(`Delete ${label}?`);
    }
  });

  it("lets the language place the domain in a button's label", () => {
    const { detail } = categoriesCopy(wordsWith({ categoryRestoreLabel: "{{domain}} wiederherstellen", categoryRemoveLabel: "{{domain}} entfernen" }));
    expect([detail.restoreLabel("example.com"), detail.removeLabel("example.com")]).toEqual(["example.com wiederherstellen", "example.com entfernen"]);
    expect(categoriesCopy(ENGLISH).detail.restoreLabel("example.com")).toBe("Restore example.com");
  });

  it("changes a verdict's word and never its colours", () => {
    const { label, ...colours } = verdictStyle(categoryCheck(), wordsWith({ verdictPartial: "Teilweise" }));
    expect(label).toBe("Teilweise");
    expect(verdictStyle(categoryCheck(), ENGLISH)).toEqual({ label: "Partially blocked", ...colours });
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
      [words.t("settings.recovery", { username: account().username, setting: "FAMILYFI_DEFAULT_PASSWORD" }), words.t("settings.loginCreateTitle", { name: "Sam" }), createLoginLede({ name: "Sam" }, words)],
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
      ...everyFinding.map((each) => {
        const { title, seen, why, fix, guide, show } = checkupCopy(each, words);
        return [title, seen, why, fix, guide?.label, show?.label];
      }),
      driftRows(drift(), words).map((row) => [row.label, row.familyfi, row.gateway]),
      (["internet", "categories", "apps", "websites", "countries", "traffic"] as const).flatMap((what) =>
        [true, false].flatMap((blocks) => [true, false].flatMap((scheduled) => [null, 1, 2].map((devices) => leftoverPolicyLine({ blocks, what, devices, scheduled }, words)))),
      ),
      [policy({ copyOf: "Bedtime" }), policy({ copyOf: "Bedtime", enabled: false }), policy({ copyOf: "Bedtime", blocks: false })].map((each) => leftoverCopyNote(each, words)),
      [1, 2].map((count) => leftoverRemovalNotice({ removed: Array(count).fill("a"), skipped: Array(count).fill("a"), failed: Array(count).fill("a") }, words)),
      outsideDnsNote({ filterValues: websites("one.example"), scope: "network", groupIds: [], networkIds: ["n1"] }, [], checkup({ findings: [finding("dns_override", "note", { networks: twoNetworks })] }), words),
      [null, checkup(), checkup({ ranAt: NOW.toISOString(), findings: [finding("home_port", "problem"), finding("sonos_mixed", "note")] }), checkup({ ranAt: "2026-11-16T05:00:00Z" }), checkup({ ranAt: "2026-11-06T05:00:00Z" })].map((each) => checkupSummary(each, NOW, words)),
      (["quarantine", "dns", "countries"] as const).flatMap((builtIn) => [
        protectionTitle({ builtIn }, words),
        ...[
          { scope: "network" as const, groupIds: [], networkIds: ["n1", "gone"] },
          { scope: "group" as const, groupIds: [], networkIds: [] },
          { scope: "group" as const, groupIds: ["g1", "gone", "g2"], networkIds: [] },
        ].map((covers) => protectionLine({ builtIn, countries: ["KP"], ...covers }, [{ id: "g1", name: "Sam" }], [{ id: "n1", name: "LAN" }], words)),
      ]),
      called(privateAddressCopy(words), 2),
      called(filterPluginCopy(words)),
      called({ ...filterSwitchCopy(words), rulesSub: SUMMARIES.map(([total, changed, nothing]) => filterSwitchCopy(words).rulesSub(total, changed, nothing, "Sam")) }),
      called(checkupPageCopy(words), 1),
      { ...called(categoriesCopy(words), 1), resolver: { ...categoriesCopy(words).resolver, placeholder: "" } },
      deleteCategoryCopy({ label: "Gambling" }, words),
      (["seed", "user"] as const).flatMap((source) => (["on", "off"] as const).map((block) => categoriesCopy(words).detail.removeMessage({ block, source }, "Adult"))),
      [null, categoryCheck(), categoryCheck({ verdict: "unknown", source: "unknown" }), categoryCheck({ source: "dhcp", networks: [{ id: "n1", name: "LAN", verdict: "open", error: null, servers }] })].map((each) => categoryCheckLine(each, NOW.getTime(), words)),
      (["blocked", "partial", "open", "unknown"] as const).map((verdict) => verdictStyle({ verdict }, words).label),
      [sourceNoteText("seed", words), sourceNoteText("user", words), enabledNoteText(true, words), enabledNoteText(false, words)],
      [{ probeEnabled: false }, { probeDays: [] }, {}, { nextRunAt: null }].map((patch) => resolverScheduleLine({ probeEnabled: true, probeDays: [1, 2, 3, 4, 5], probeTime: "03:00", nextRunAt: "2026-11-17T08:00:00Z", ...patch }, NY, NOW, words)),
      diagnosticsCopy(words),
      [59, 11_100, 1_300_000].map((seconds) => formatUptime(seconds, words)),
      [0, 5, 150].map((minutes) => checkedAgo(new Date(NOW.getTime() - minutes * 60_000).toISOString(), NOW, words)),
      [formatPercent(18, words), requestFigures({ windowSec: 300, total: 1, errors: 0, endpoints: [] }, words).map((figure) => figure.label), words.t("settings.diagnosticsWindow", { minutes: 5 })],
    ];
  }

  it("comes from the language files, but for names and the punctuation between whole sentences", () => {
    expect(strings(everything(MARKED)).map(unmarked)).toEqual(strings(everything()));
    // Outside the entries there is only punctuation, names a family typed and an example address.
    const loose = strings(everything(MARKED)).map(outsideMarks).filter((text) => /\p{L}/u.test(text));
    expect(loose).toEqual(["Bath.", "A", "Bedtime", "Bed", "https://dns.example.com/dns-query/profile"]);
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
      // @ts-expect-error the language is required
      checkupCopy(finding("home_port", "problem"));
      // @ts-expect-error the language is required
      checkupSummary(null, NOW);
      // @ts-expect-error the language is required
      resolverScheduleLine({ probeEnabled: false, probeDays: [], probeTime: "03:00", nextRunAt: null }, NY, NOW);
    };
    expect(forgotten).toBeTypeOf("function");
  });
});
