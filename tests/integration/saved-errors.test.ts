/**
 * An error FamilyFi saves is a key and its values, so each reader gets it in their own language. A
 * sentence saved before that, and UniFi's own words, are shown as they are to everyone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getChange } from "@/app/api/v1/changes/[id]/route";
import { GET as getCheckup } from "@/app/api/v1/checkup/route";
import { POST as checkEndpoint } from "@/app/api/v1/connection/endpoints/[id]/check/route";
import { GET as listEndpoints, POST as createEndpoint } from "@/app/api/v1/connection/endpoints/route";
import { GET as getConnection } from "@/app/api/v1/connection/route";
import { GET as getTunnel } from "@/app/api/v1/connection/tunnel/route";
import { PUT as saveUnifi, GET as getUnifi } from "@/app/api/v1/settings/unifi/route";
import { GET as getUpdates } from "@/app/api/v1/settings/update/route";
import { PUT as saveSchedule } from "@/app/api/v1/settings/update/schedule/route";
import { POST as retrySync } from "@/app/api/v1/sync/retry/route";
import { GET as getSync } from "@/app/api/v1/sync/route";
import { GET as listChecks } from "@/app/api/v1/upstream/checks/route";
import { ENGLISH } from "@/i18n/english";
import { say, type Message } from "@/i18n/message";
import { FILES } from "@/i18n/tables";
import { syncProblem } from "@/lib/sync-copy";
import type { SyncStatus } from "@/lib/types";
import { APP_VERSION } from "@/lib/version";
import { runCheckup } from "@/server/checkup";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests, syncClient } from "@/server/reconciliation";
import { DEV_MOCK_ROGUE_POLICY_ID, createFixtureUnifiClient, getSharedDevMockClient } from "@/server/unifi/dev-mock";
import { UnifiConfigError, UnifiHttpError, UnifiNetworkError, UnifiTimeoutError } from "@/server/unifi/errors";
import { refreshUpdateCheck } from "@/server/update-check";
import { refreshResolverContexts } from "@/server/upstream/discovery";
import { plainDnsResolver } from "@/server/upstream/plain-dns";
import { probeCategory } from "@/server/upstream/probe";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { IOT_NETWORK, INTERNAL_NETWORK, configureConnectedHousehold, createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { pairingAdminAuth } from "../helpers/pairing";

// Stands in for a finished translation: every sentence, marked. Set before the first German answer.
const marked = (entries: Record<string, string>) => Object.fromEntries(Object.entries(entries).map(([key, text]) => [key, `DE ${text}`]));
FILES.de = { ...FILES.de, errors: marked(FILES.en!.errors!), rules: marked(FILES.en!.rules!) };

const LOCALES = ["de", "en", undefined] as const;
const BEFORE = "The gateway said no.";
const params = (id: string) => ({ params: Promise.resolve({ id }) });

let auth: SessionAuth;
const ask = (path: string, language?: string, init: RequestInit = {}) =>
  request(path, { ...init, auth, headers: { "content-type": "application/json", ...(language ? { "accept-language": language } : {}) } });

/** What German, English and a request that names no language read. */
async function readers(read: (language?: string) => Promise<string | null | undefined>) {
  const [german, english, plain] = [await read("de"), await read("en"), await read()];
  expect(plain).toBe(english);
  return { german, english };
}

/** An answer in the language asked for, which it names. */
async function body<T>(response: Response, language?: string, status = 200): Promise<T> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-language")).toBe(language ?? "en");
  expect(response.headers.get("vary")).toContain("Accept-Language");
  return (await response.json()) as T;
}

const household = () => prisma().household.findUniqueOrThrow({ where: { id: "default" } });
/** Through the route, so every answer here, with a `failure` and without one, is checked against the contract. */
const lastSync = async (language?: string) => body<SyncStatus>(await getSync(ask("/api/v1/sync", language)), language);

/** Every place that shows why a sync failed. */
const syncReaders = (changeId: string) => ({
  "SyncStatus.lastRun.error": async (language?: string) => (await lastSync(language)).lastRun!.error,
  "SyncStatus.changes.error": async (language?: string) => (await lastSync(language)).changes.find((change) => change.id === changeId)!.error,
  "Change.error": async (language?: string) => (await body<{ change: { error: string } }>(await getChange(ask(`/api/v1/changes/${changeId}`, language), params(changeId)), language)).change.error,
  "ConnectionStatus.unifi.error": async (language?: string) => (await body<{ unifi: { error: string } }>(await getConnection(ask("/api/v1/connection", language)), language)).unifi.error,
  "ConnectionStatus.lastChange.error": async (language?: string) => (await body<{ lastChange: { error: string } }>(await getConnection(ask("/api/v1/connection", language)), language)).lastChange.error,
  "UnifiSettings.connectionError": async (language?: string) => (await body<{ unifi: { connectionError: string } }>(await getUnifi(ask("/api/v1/settings/unifi", language)), language)).unifi.connectionError,
});

describe("saved errors", () => {
  beforeEach(async () => {
    vi.stubEnv("FAMILYFI_MODE", "dev");
    await resetDatabase();
    await configureConnectedHousehold();
    auth = await pairingAdminAuth();
  });
  afterEach(() => {
    setReconcileClientForTests(undefined);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** A pass that fails to reach the gateway, with the change it settles. */
  async function failedPass(error: unknown): Promise<string> {
    const client = createFixtureUnifiClient();
    vi.spyOn(client, "listZones").mockRejectedValue(error);
    setReconcileClientForTests(client);
    const { change } = (await (await retrySync(ask("/api/v1/sync/retry", undefined, { method: "POST" }))).json()) as { change: { changeId: string } };
    await runReconcileOnce();
    return change.changeId;
  }

  describe("a sync", () => {
    it("saves why it failed as a key, and every reader gets their language", async () => {
      const changeId = await failedPass(new UnifiHttpError(401, "GET", "/v1/sites/s/firewall/zones", "Unauthorized"));
      const saved = JSON.stringify(say("errors.gatewayKeyRejected"));
      expect((await prisma().syncRun.findFirstOrThrow()).error).toBe(saved);
      expect((await prisma().changeResult.findUniqueOrThrow({ where: { id: changeId } })).error).toBe(saved);
      expect((await household()).connectionError).toBe(saved);
      for (const [field, read] of Object.entries(syncReaders(changeId))) {
        expect(await readers(read), field).toEqual({ german: `DE ${ENGLISH.t("errors.gatewayKeyRejected")}`, english: ENGLISH.t("errors.gatewayKeyRejected") });
      }
    });

    it("shows UniFi's own words, and a sentence saved before, unchanged to everyone", async () => {
      const refused = new UnifiHttpError(400, "GET", "/v1/sites/s/firewall/zones", "api.err.Invalid");
      const changeId = await failedPass(refused);
      for (const [field, read] of Object.entries(syncReaders(changeId))) expect(await readers(read), field).toEqual({ german: refused.message, english: refused.message });
      const { lastRun } = await lastSync("de");
      expect(lastRun).toMatchObject({ status: "failed", error: refused.message });
      expect(lastRun).not.toHaveProperty("failure");
      // English saved by an earlier version, one that starts like a saved error, and one of a later version's.
      for (const old of [ENGLISH.t("errors.gatewayUnreachable"), "{not JSON", '{"key":"errors.noSuchError"}']) {
        await prisma().syncRun.updateMany({ data: { error: old } });
        await prisma().changeResult.updateMany({ data: { error: old } });
        await prisma().household.update({ where: { id: "default" }, data: { connectionError: old } });
        for (const [field, read] of Object.entries(syncReaders(changeId))) expect(await readers(read), field).toEqual({ german: old, english: old });
      }
    });

    it("keeps a family's name as a value of the error it is in", async () => {
      const client = createFixtureUnifiClient();
      setReconcileClientForTests(client);
      await runReconcileOnce();
      const group = await createFamilyGroup("Betsy");
      await prisma().rule.create({ data: { name: "Pause", kind: "internet", systemGroupId: group.id, groups: { create: { groupId: group.id } } } });
      const device = await seedDevice({ mac: "02:00:00:00:09:09", groupId: group.id, networkId: INTERNAL_NETWORK });
      await prisma().device.update({ where: { mac: device.mac }, data: { networkId: null, zoneId: null } });
      await runReconcileOnce();
      const run = await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } });
      expect(JSON.parse(run.error!)).toEqual({ key: "errors.coverageNoZone", values: { group: "Betsy" } });
      const english = "Betsy's assigned devices have no firewall zone, so UniFi has no policy.";
      expect(await readers(async (language) => (await lastSync(language)).lastRun!.error)).toEqual({ german: `DE ${english}`, english });
      expect((await lastSync()).lastRun).not.toHaveProperty("failure");
    });

    it("saves its own sentence about the gateway's zones as a key", async () => {
      const client = createFixtureUnifiClient();
      client.state.zones = client.state.zones.filter((zone) => zone.name.toLowerCase() !== "external");
      setReconcileClientForTests(client);
      await runReconcileOnce();
      const english = "No External/WAN firewall zone was found.";
      expect(await readers(async (language) => (await lastSync(language)).lastRun!.error)).toEqual({ german: `DE ${english}`, english });
    });

    it("leaves a policy's own error in English", async () => {
      const client = createFixtureUnifiClient();
      client.createError = () => new UnifiHttpError(500, "POST", "/v1/sites/x/firewall/policies", "zone down");
      setReconcileClientForTests(client);
      await runReconcileOnce();
      const policy = await prisma().appPolicy.findFirstOrThrow();
      expect(policy.lastError).toBe("UniFi POST /v1/sites/x/firewall/policies failed with HTTP 500: zone down");
      expect((await lastSync("de")).lastRun).toMatchObject({ status: "partial", failure: "gateway_error", error: `DE ${ENGLISH.t("errors.gatewayProblem")}` });
    });

    const network = (code: string) => new UnifiNetworkError(`UniFi request failed: ${code}`, { cause: Object.assign(new Error(code), { code }) });
    it.each([
      ["untrusted_certificate", false, network("DEPTH_ZERO_SELF_SIGNED_CERT"), "FamilyFi doesn't trust the gateway"],
      ["unreachable", false, network("ECONNREFUSED"), "FamilyFi can't reach the gateway"],
      ["cloud_unreachable", true, network("ENOTFOUND"), "FamilyFi can't reach the console"],
      ["gateway_error", false, new UnifiHttpError(503, "GET", "/v1/sites", "busy"), "UniFi ran into a problem"],
      ["timed_out", false, new UnifiTimeoutError("GET", "/v1/sites"), "UniFi isn't answering"],
      ["key_rejected", false, new UnifiHttpError(403, "GET", "/v1/sites", "Forbidden"), "UniFi refused the API key"],
    ] as const)("tells the Sync card a sync failed with %s, whatever the reader's language", async (failure, cloud, error, title) => {
      if (cloud) await prisma().household.update({ where: { id: "default" }, data: { unifiMode: "cloud", unifiConsoleId: "console", unifiBaseUrl: null } });
      await failedPass(error);
      for (const language of LOCALES) {
        const sync = await lastSync(language);
        expect(sync.lastRun!.failure).toBe(failure);
        // The card's own words are the reader's elsewhere; here they show which card it is.
        expect(syncProblem(sync, ENGLISH)).toMatchObject({ title, detail: null });
      }
    });

    it("names the failure of a lost connection too, and none where it doesn't know it", async () => {
      await prisma().syncRun.create({ data: { requestedRevision: 1, status: "pending" } });
      await prisma().household.update({ where: { id: "default" }, data: { connectionStatus: "error", connectionError: JSON.stringify(say("errors.gatewayTimedOut")) } });
      expect((await lastSync()).lastRun).toMatchObject({ failure: "timed_out", error: ENGLISH.t("errors.gatewayTimedOut") });
      // Saved as a sentence by an earlier version: the general card, with that sentence, until the next sync.
      await prisma().household.update({ where: { id: "default" }, data: { connectionError: ENGLISH.t("errors.gatewayTimedOut") } });
      const old = await lastSync();
      expect(old.lastRun).not.toHaveProperty("failure");
      expect(syncProblem(old, ENGLISH)).toMatchObject({ title: "Sync couldn't reach UniFi", detail: ENGLISH.t("errors.gatewayTimedOut") });
    });
  });

  describe("Checkup", () => {
    async function checkup(client: ReturnType<typeof createFixtureUnifiClient>) {
      setReconcileClientForTests(client);
      const row = await household();
      await runCheckup(row, syncClient(row));
    }
    type Checkup = { checkup: { error: string | null; findings: { check: string; details: { policies?: { copyOf?: string }[] } }[] } };
    const state = async (language?: string) => (await body<Checkup>(await getCheckup(ask("/api/v1/checkup", language)), language)).checkup;

    it("says why it could not finish in the reader's language, and UniFi's words as they are", async () => {
      const client = createFixtureUnifiClient();
      const zones = vi.spyOn(client, "listZones").mockRejectedValue(new UnifiConfigError(say("errors.unifiNotConfigured")));
      await checkup(client);
      expect((await household()).checkupError).toBe(JSON.stringify(say("errors.unifiNotConfigured")));
      expect(await readers(async (language) => (await state(language)).error)).toEqual({ german: "DE UniFi is not configured.", english: "UniFi is not configured." });
      const refused = new UnifiHttpError(401, "GET", "/v1/sites", "api.err.Invalid");
      zones.mockRejectedValue(refused);
      await checkup(client);
      // Checkup keeps UniFi's words; only Sync says a refused key plainly.
      expect(await readers(async (language) => (await state(language)).error)).toEqual({ german: refused.message, english: refused.message });
      await prisma().household.update({ where: { id: "default" }, data: { checkupError: "UniFi is not configured." } });
      expect(await readers(async (language) => (await state(language)).error)).toEqual({ german: "UniFi is not configured.", english: "UniFi is not configured." });
    });

    const copyOf = async (language?: string) => (await state(language)).findings.find((finding) => finding.check === "leftover_policies")!.details.policies![0]!.copyOf;
    async function savedCopyOf() {
      const finding = await prisma().checkupFinding.findUniqueOrThrow({ where: { key: "leftover_policies" } });
      return (finding.details as { policies: { copyOf?: unknown }[] }).policies[0]!.copyOf;
    }
    /** Names the leftover like the gateway's copy of `policyId`, and looks. */
    async function copy(client: ReturnType<typeof createFixtureUnifiClient>, policyId: string) {
      client.state.policies.find((policy) => policy.id === DEV_MOCK_ROGUE_POLICY_ID)!.name = client.state.policies.find((policy) => policy.id === policyId)!.name;
      await checkup(client);
    }

    it("names FamilyFi's own rule in the reader's language, and a family's as they typed it", async () => {
      const client = createFixtureUnifiClient({ friendlyNames: true });
      setReconcileClientForTests(client);
      await runReconcileOnce();
      const quarantine = await prisma().appPolicy.findFirstOrThrow({ where: { ownerScope: "quarantine" } });
      await copy(client, quarantine.unifiPolicyId!);
      expect(await savedCopyOf()).toEqual({ key: "rules.nameQuarantine" });
      expect(await readers(copyOf)).toEqual({ german: "DE Quarantine", english: "Quarantine" });
      // A rule the family named the same, and one named like a saved error.
      const scope = { connectionIdentity: quarantine.connectionIdentity, siteId: quarantine.siteId, zoneId: quarantine.zoneId, ipVersion: "dual" as const, desiredFingerprint: "x", desiredRevision: 1 };
      for (const name of ["Quarantine", '{"key":"rules.nameQuarantine"}']) {
        await prisma().appPolicy.deleteMany();
        await prisma().rulePolicy.deleteMany();
        const rule = await prisma().rule.create({ data: { name, kind: "internet" } });
        await prisma().rulePolicy.create({ data: { ...scope, ruleId: rule.id, windowKey: "always", unifiPolicyId: quarantine.unifiPolicyId } });
        await copy(client, quarantine.unifiPolicyId!);
        expect(await savedCopyOf()).toBe(name);
        expect(await readers(copyOf)).toEqual({ german: name, english: name });
      }
      // The other built-in rules are known by id, and a group's own policy whose group is gone by what it is.
      for (const [id, key, name] of [["dns", "rules.nameLockDns", "Lock DNS"], ["countries", "rules.nameCountries", "Block countries"]] as const) {
        await prisma().rulePolicy.deleteMany();
        await prisma().rulePolicy.create({ data: { ...scope, ruleId: id, windowKey: "always", unifiPolicyId: quarantine.unifiPolicyId } });
        await copy(client, quarantine.unifiPolicyId!);
        expect(await savedCopyOf()).toEqual({ key });
        expect(await readers(copyOf)).toEqual({ german: `DE ${name}`, english: name });
      }
      await prisma().rulePolicy.deleteMany();
      await prisma().appPolicy.create({ data: { ...scope, ownerScope: "group", unifiPolicyId: quarantine.unifiPolicyId } });
      await copy(client, quarantine.unifiPolicyId!);
      expect(await readers(copyOf)).toEqual({ german: "DE a group", english: "a group" });
    });

    it("shows a name saved before unchanged, and leaves out one it can't read", async () => {
      const policy = { id: "p", name: "FamilyFi Quarantine", enabled: true, blocks: true, what: "internet", devices: 1, scheduled: false };
      const save = (value: unknown) =>
        prisma().checkupFinding.upsert({
          where: { key: "leftover_policies" },
          create: { key: "leftover_policies", check: "leftover_policies", subject: "p", firstSeenAt: new Date(), lastSeenAt: new Date(), details: { policies: [{ ...policy, copyOf: value }] } as object },
          update: { details: { policies: [{ ...policy, copyOf: value }] } as object },
        });
      await save("Quarantine");
      expect(await readers(copyOf)).toEqual({ german: "Quarantine", english: "Quarantine" });
      await save({ key: "rules.noSuchName" });
      expect(await readers(copyOf)).toEqual({ german: undefined, english: undefined });
    });
  });

  it("says why an update failed in the reader's language", async () => {
    await refreshUpdateCheck({ fetchImpl: async () => new Response(JSON.stringify([{ tag_name: `v${APP_VERSION}` }])) });
    await prisma().household.update({ where: { id: "default" }, data: { updateRequestedAt: new Date(Date.now() - 31 * 60_000), updateTargetVersion: "999.0.0", updateStatus: "requested" } });
    const read = async (language?: string) => (await body<{ lastRun: { error: string } }>(await getUpdates(ask("/api/v1/settings/update", language)), language)).lastRun.error;
    const english = "Watchtower did not report a result within 30 minutes.";
    expect(await readers(read)).toEqual({ german: `DE ${english}`, english });
    expect((await household()).updateError).toBe(JSON.stringify(say("errors.updateNoResult")));
    const saved = await saveSchedule(ask("/api/v1/settings/update/schedule", "de", { method: "PUT", body: JSON.stringify({ enabled: false, days: [0], time: "00:00" }) }));
    expect((await body<{ lastRun: { error: string } }>(saved, "de")).lastRun.error).toBe(`DE ${english}`);
    await prisma().household.update({ where: { id: "default" }, data: { updateError: BEFORE } });
    expect(await readers(read)).toEqual({ german: BEFORE, english: BEFORE });
  });

  it("says why a route didn't answer in the reader's language", async () => {
    const route = await prisma().connectionEndpoint.create({ data: { url: "https://127.0.0.1:1", transport: "lan", kind: "own" } });
    await prisma().household.update({ where: { id: "default" }, data: { remoteEndpointId: route.id } });
    const english = "Nothing at 127.0.0.1:1 accepted the connection.";
    type Reach = { reachability: { message: string } };
    const check = async (language?: string) =>
      (await body<Reach>(await checkEndpoint(ask(`/api/v1/connection/endpoints/${route.id}/check`, language, { method: "POST" }), params(route.id)), language)).reachability.message;
    const tunnel = async (language?: string) => (await body<{ tunnel: Reach }>(await getTunnel(ask("/api/v1/connection/tunnel", language)), language)).tunnel.reachability.message;
    expect(await readers(check)).toEqual({ german: `DE ${english}`, english });
    expect(await readers(tunnel)).toEqual({ german: `DE ${english}`, english });
    const saved = (await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: route.id } })).checkMessage;
    expect(JSON.parse(saved!)).toEqual({ key: "errors.routeCheckRefused", values: { address: "127.0.0.1:1" } });
    await prisma().connectionEndpoint.update({ where: { id: route.id }, data: { checkMessage: BEFORE } });
    expect(await readers(tunnel)).toEqual({ german: BEFORE, english: BEFORE });
  });

  it("says why a filter check saw nothing in the reader's language, and keeps the saved resolver in English", async () => {
    await ensureUpstreamCategories();
    const key = Buffer.from([1]);
    await prisma().household.update({ where: { id: "default" }, data: { dohUrl: null, unifiKeyCiphertext: key, unifiKeyIv: key, unifiKeyAuthTag: key } });
    const mock = getSharedDevMockClient();
    const networks = new Map(mock.state.networks.map((network) => [network.id, network]));
    networks.get(INTERNAL_NETWORK)!.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER", dnsServerIpAddressesOverride: ["192.0.2.53", "192.0.2.54"] };
    networks.get(IOT_NETWORK)!.enabled = false;
    const group = await createFamilyGroup("Betsy");
    await seedDevice({ mac: "02:00:00:00:02:01", groupId: group.id, networkId: IOT_NETWORK });
    const category = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug: "video" } });
    const probe = () =>
      probeCategory(category.id, {
        // One server answers with too few bytes; the other's connection fails in the system's words.
        dnsResolver: (server) =>
          plainDnsResolver({ server, timeoutMs: 50, exchange: async () => { if (server === "192.0.2.54") throw new Error("connect EHOSTUNREACH"); return new Uint8Array(2); } }),
      });
    expect((await probe()).map((outcome) => outcome.verdict)).toEqual(["unknown", "unknown"]);

    const off: Message = say("errors.resolverNetworkOff");
    const saved = await prisma().upstreamCheck.findFirstOrThrow({ where: { categoryId: category.id, groupId: null } });
    const results = saved.networkResults as { id: string; error: unknown; servers: { error: unknown; results: { error?: unknown }[] }[] }[];
    expect(results.find((network) => network.id === IOT_NETWORK)!.error).toEqual(off);
    const internal = results.find((network) => network.id === INTERNAL_NETWORK)!;
    expect(internal.servers.map((server) => server.error)).toEqual([{ key: "errors.dnsReplyShort" }, "connect EHOSTUNREACH"]);
    // Neither is drawn, so both stay in English.
    expect(internal.servers[0]!.results[0]!.error).toBe("DNS reply shorter than its header.");
    expect(saved.error).toBe("Network is disabled.");
    const groupCheck = await prisma().upstreamCheck.findFirstOrThrow({ where: { categoryId: category.id, groupId: group.id } });
    const snapshots = [saved.resolverContext, groupCheck.resolverContext, (await household()).upstreamResolverSnapshot, (await prisma().group.findUniqueOrThrow({ where: { id: group.id } })).upstreamResolverSnapshot];
    for (const snapshot of snapshots as { reason: unknown; networks: { id: string; reason: unknown }[] }[]) {
      expect(snapshot.reason).toBe("Network is disabled.");
      expect(snapshot.networks.find((network) => network.id === IOT_NETWORK)!.reason).toBe("Network is disabled.");
    }

    type Checks = { checks: { groupId: string | null; error: string | null; networks: { id: string; error: string | null; servers: { error: string | null }[] }[] }[] };
    const read = async (language?: string) => (await body<Checks>(await listChecks(ask("/api/v1/upstream/checks", language)), language)).checks.find((check) => check.groupId === null)!;
    const network = (check: Checks["checks"][number], id: string) => check.networks.find((each) => each.id === id)!;
    expect(await readers(async (language) => network(await read(language), IOT_NETWORK).error)).toEqual({ german: "DE Network is disabled.", english: "Network is disabled." });
    expect(await readers(async (language) => network(await read(language), INTERNAL_NETWORK).servers[0]!.error)).toEqual({ german: "DE DNS reply shorter than its header.", english: "DNS reply shorter than its header." });
    expect(await readers(async (language) => network(await read(language), INTERNAL_NETWORK).servers[1]!.error)).toEqual({ german: "connect EHOSTUNREACH", english: "connect EHOSTUNREACH" });
    expect((await read("de")).error).toBe("Network is disabled.");
    // Refreshed again, unchanged, with the checks still there, whichever language read them.
    await refreshResolverContexts();
    expect((await prisma().upstreamCheck.findMany({ where: { categoryId: category.id } })).map((check) => check.id).sort()).toEqual([saved.id, groupCheck.id].sort());

    const old = [{ id: IOT_NETWORK, name: "IoT", verdict: "unknown", error: BEFORE, servers: [{ address: "192.0.2.1", verdict: "unknown", error: '{"key":"errors.resolverNetworkOff"}' }] }];
    await prisma().upstreamCheck.update({ where: { id: saved.id }, data: { networkResults: old } });
    expect(await readers(async (language) => network(await read(language), IOT_NETWORK).error)).toEqual({ german: BEFORE, english: BEFORE });
    // Text in a Json column is always text: only an object is a saved error.
    expect(network(await read("de"), IOT_NETWORK).servers[0]!.error).toBe('{"key":"errors.resolverNetworkOff"}');
  });

  it("says in the reader's language that a DNS server refused, or sent a reply that can't be read", async () => {
    await ensureUpstreamCategories();
    const key = Buffer.from([1]);
    await prisma().household.update({ where: { id: "default" }, data: { dohUrl: null, unifiKeyCiphertext: key, unifiKeyIv: key, unifiKeyAuthTag: key } });
    const network = getSharedDevMockClient().state.networks.find((each) => each.id === INTERNAL_NETWORK)!;
    network.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER", dnsServerIpAddressesOverride: ["192.0.2.53", "192.0.2.54"] };
    const category = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug: "video" } });
    // One server refuses (RCODE 5); the other promises an answer its reply doesn't hold.
    const reply = (packet: Uint8Array, server: string) =>
      server === "192.0.2.53" ? new Uint8Array([packet[0]!, packet[1]!, 0x81, 0x85, 0, 0, 0, 0, 0, 0, 0, 0]) : new Uint8Array([packet[0]!, packet[1]!, 0x81, 0x80, 0, 0, 0, 1, 0, 0, 0, 0]);
    const outcomes = await probeCategory(category.id, {
      dnsResolver: (server) => plainDnsResolver({ server, timeoutMs: 50, exchange: async (_transport, packet) => reply(packet, server) }),
    });
    expect(outcomes.map((outcome) => outcome.verdict)).toEqual(["unknown"]);

    const refused = "DNS query failed with RCODE 5.";
    const unreadable = "Missing resource record.";
    const saved = await prisma().upstreamCheck.findFirstOrThrow({ where: { categoryId: category.id, groupId: null } });
    const { servers } = (saved.networkResults as { id: string; servers: { error: unknown; results: { error?: unknown; rcode: unknown; blocked: unknown }[] }[] }[]).find((each) => each.id === INTERNAL_NETWORK)!;
    expect(servers.map((server) => server.error)).toEqual([say("errors.dnsQueryFailed", { code: 5 }), say("errors.dnsRecordMissing")]);
    // Not drawn, so in English, and still no verdict.
    expect(servers.map((server) => server.results[0])).toMatchObject([{ error: refused, blocked: null, rcode: null }, { error: unreadable, blocked: null, rcode: null }]);
    expect(saved.error).toBe(refused);

    type Checks = { checks: { groupId: string | null; error: string | null; networks: { id: string; servers: { error: string | null }[] }[] }[] };
    const read = async (language?: string) => (await body<Checks>(await listChecks(ask("/api/v1/upstream/checks", language)), language)).checks.find((check) => check.groupId === null)!;
    const errorOf = (server: number) => async (language?: string) => (await read(language)).networks.find((each) => each.id === INTERNAL_NETWORK)!.servers[server]!.error;
    expect(await readers(errorOf(0))).toEqual({ german: `DE ${refused}`, english: refused });
    expect(await readers(errorOf(1))).toEqual({ german: `DE ${unreadable}`, english: unreadable });
    expect((await read("de")).error).toBe(refused);

    // Over DNS over HTTPS the same failure is only the check's own error, which stays in English too.
    await prisma().household.update({ where: { id: "default" }, data: { dohUrl: "https://dns.example.com/dns-query" } });
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => new Response(new Uint8Array(reply(init!.body as Uint8Array, "192.0.2.53")))) as typeof fetch;
    await probeCategory(category.id, { fetchImpl });
    expect(await prisma().upstreamCheck.findFirstOrThrow({ where: { categoryId: category.id, groupId: null } })).toMatchObject({ verdict: "unknown", error: refused, networkResults: [] });
  });

  it("names the language on every answer that can hold a saved error, or a change", async () => {
    const own = (language?: string) => ask("/api/v1/connection/endpoints", language, { method: "POST", body: JSON.stringify({ url: "https://home.example.com", transport: "lan", trustMode: "system" }) });
    await body(await createEndpoint(own("de")), "de", 201);
    await body(await listEndpoints(ask("/api/v1/connection/endpoints", "de")), "de");
    await body(await retrySync(ask("/api/v1/sync/retry", "de", { method: "POST" })), "de");
    const key = Buffer.from([1]);
    await prisma().household.update({ where: { id: "default" }, data: { unifiKeyLastFour: "abcd", unifiKeyCiphertext: key, unifiKeyIv: key, unifiKeyAuthTag: key, connectionStatus: "error", connectionError: JSON.stringify(say("errors.gatewayTimedOut")) } });
    const response = await saveUnifi(ask("/api/v1/settings/unifi", "de", { method: "PUT", body: JSON.stringify({ manageAllNetworks: true }) }));
    expect((await body<{ unifi: { connectionError: string } }>(response, "de")).unifi.connectionError).toBe(`DE ${ENGLISH.t("errors.gatewayTimedOut")}`);
  });
});
