import { AccountKind, AssignmentState, FamilyRole, GroupKind, RuleKind, RuleMode, SessionKind } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as exportRoute } from "@/app/api/v1/settings/export/route";
import { POST as importRoute } from "@/app/api/v1/settings/import/route";
import { CSRF_COOKIE, SESSION_COOKIE } from "@/lib/constants";
import type { ImportSummary } from "@/lib/types";
import { APP_VERSION } from "@/lib/version";
import { readArchive, writeArchive } from "@/server/archive";
import { createSession, hashPassword } from "@/server/auth";
import { dumpDatabase, setDatabaseDumpForTests } from "@/server/database-dump";
import { prisma } from "@/server/db";
import { exportHousehold, householdConfig, IMPORT_MAX_BYTES, importHousehold, type HouseholdConfig } from "@/server/household-export";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { stopAutoUpdateForTests } from "@/server/updater";
import { stopUpstreamProbeForTests } from "@/server/upstream/schedule";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { updateUpstreamCategory } from "@/server/upstream/categories";
import { answered } from "../helpers/answered";
import { ADMIN_POLICY_ID, configureConnectedHousehold, createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const FILES = { allowed: ["manifest.json", "config.json", "database.dump"], maxFileBytes: 50 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024 };
const SECRET_BYTES = new Uint8Array([7, 7, 7, 7]);

/** A signed-in browser, and the account it acts as: who an import is recorded against. */
type Importer = SessionAuth & { accountId: string };

async function recoveryAuth(): Promise<Importer> {
  const auth = authFromLogin(
    await login(
      request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }),
      }),
    ),
  );
  return { ...auth, accountId: (await prisma().account.findUniqueOrThrow({ where: { username: "admin" } })).id };
}

async function sessionFor(username: string): Promise<Importer> {
  const account = await prisma().account.findUniqueOrThrow({ where: { username } });
  const issued = await createSession({ accountId: account.id, username, kind: SessionKind.cookie });
  return { cookie: `${SESSION_COOKIE}=${issued.raw}; ${CSRF_COOKIE}=${issued.csrf}`, csrf: issued.csrf, accountId: account.id };
}

/** The export as the browser downloads it: the route's own headers and bytes. */
async function downloadedArchive(auth: SessionAuth): Promise<Buffer> {
  const response = await exportRoute(request("/api/v1/settings/export", { auth }));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/gzip");
  expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="familyfi-export-\d{4}-\d{2}-\d{2}\.tar\.gz"$/);
  return Buffer.from(await response.arrayBuffer());
}

async function exportArchive(): Promise<Buffer> {
  return (await exportHousehold()).archive;
}

function uploadedImport(auth: SessionAuth, mode: string, body: Buffer) {
  return importRoute(
    request(`/api/v1/settings/import?mode=${mode}`, { method: "POST", auth, headers: { "content-type": "application/gzip" }, body: new Uint8Array(body) }),
  );
}

/** Previews or applies an import as `importer`. A mode the route refuses, or a caller with no account given (the paired phone), goes through the route. */
function importRequest(importer: SessionAuth & { accountId?: string }, mode: string, body: Buffer) {
  if ((mode !== "preview" && mode !== "apply") || !importer.accountId) return uploadedImport(importer, mode, body);
  const accountId = importer.accountId;
  return answered("POST /api/v1/settings/import", () => importHousehold(mode, body, { accountId }));
}

async function imported(importer: Importer, body: Buffer): Promise<ImportSummary> {
  const response = await importRequest(importer, "apply", body);
  expect(response.status).toBe(200);
  const json = (await response.json()) as { summary: ImportSummary; change: { changeId: string } };
  expect(json.change.changeId).toBeTruthy();
  return json.summary;
}

/** A household with something of everything an export carries, and secrets it must not. */
async function buildHousehold() {
  await configureConnectedHousehold();
  await prisma().household.update({
    where: { id: "default" },
    data: {
      timezone: "Europe/London",
      displayName: "The Testers",
      assistantMode: "cloudflare",
      assistantUrl: "https://mcp.example.com",
      assistantTeamDomain: "household.cloudflareaccess.com",
      assistantAud: "a".repeat(64),
      quarantineEnforced: true,
      unifiKeyCiphertext: SECRET_BYTES,
      unifiKeyIv: SECRET_BYTES,
      unifiKeyAuthTag: SECRET_BYTES,
      unifiKeyLastFour: "abcd",
      updateSchedule: "15 3 * * 6",
      // Import re-arms the DNS check, whose catch-up would otherwise sweep into the next test.
      dohProbeEnabled: false,
    },
  });
  const child = await createFamilyGroup("Betsy");
  const parents = await prisma().group.create({ data: { kind: GroupKind.family, name: "Parents", familyRole: FamilyRole.adult } });
  const things = await prisma().group.create({ data: { kind: GroupKind.things, name: "TVs", monogram: "TV" } });
  await prisma().account.create({
    data: { username: "parent", displayName: "Parent", kind: AccountKind.personal, isAdmin: true, groupId: parents.id, passwordHash: await hashPassword("parent-password-1") },
  });
  await seedDevice({ mac: "02:00:00:00:00:01", groupId: child.id });
  await seedDevice({ mac: "02:00:00:00:00:02", groupId: things.id });
  await seedDevice({ mac: "02:00:00:00:00:03" });
  await prisma().rule.update({ where: { id: "protections" }, data: { picks: ["ADVERTISEMENT", "workarounds"], blockPrivateRelay: true, groups: { create: { groupId: child.id } } } });
  await ensureUpstreamCategories();
  const seeded = await prisma().upstreamCategory.findFirstOrThrow({ where: { source: "seed" }, include: { domains: true }, orderBy: { slug: "asc" } });
  await prisma().upstreamCategory.update({ where: { id: seeded.id }, data: { enabled: false, disabledAt: new Date() } });
  await prisma().upstreamDomain.update({ where: { id: seeded.domains[0].id }, data: { removedAt: new Date() } });
  await prisma().upstreamCategory.create({
    data: { slug: "homework", label: "Homework", monogram: "HW", source: "user", domains: { create: [{ domain: "games.example.com", source: "user" }] } },
  });
  await prisma().connectionEndpoint.createMany({
    data: [
      { url: "https://familyfi.home.example", kind: "own", transport: "lan", priority: 1 },
      {
        url: "https://familyfi.example.com",
        kind: "own",
        transport: "cloudflare",
        edgeAuth: "serviceToken",
        edgeTokenCiphertext: SECRET_BYTES,
        edgeTokenIv: SECRET_BYTES,
        edgeTokenAuthTag: SECRET_BYTES,
        edgeTokenVersion: 1,
        priority: 2,
      },
      { url: "https://quick-words.trycloudflare.com", kind: "quick", transport: "cloudflare", priority: 3 },
    ],
  });
  return { child, parents, things, seededSlug: seeded.slug, struckDomain: seeded.domains[0].domain };
}

const DUMP = Buffer.from("PGDMP stand-in");
/** The household's own rule; the export also carries the built-in Block countries rule. */
const bedtime = <T extends HouseholdConfig>(config: T): T["rules"][number] => config.rules.find((rule) => rule.id !== "countries" && rule.id !== "protections")!;

beforeEach(async () => {
  await resetDatabase();
  setDatabaseDumpForTests(async () => ({ data: DUMP }));
});

afterEach(() => {
  // Import re-arms both schedules; a later test's reset must not race them.
  stopUpstreamProbeForTests();
  stopAutoUpdateForTests();
  setDatabaseDumpForTests(async () => ({ data: null, reason: "Integration tests do not run pg_dump." }));
  setReconcileClientForTests(undefined);
});

describe("household export", () => {
  it("carries the configuration without secrets, and imports back to the same household", async () => {
    const built = await buildHousehold();
    // The TVs' Block button stands for their video rule; Block countries never can, even on import.
    const video = await prisma().rule.create({
      data: { name: "TV video", kind: RuleKind.category, mode: RuleMode.always, targetIds: [4], groups: { create: { groupId: built.things.id } } },
    });
    await prisma().group.update({ where: { id: built.things.id }, data: { blockButtonRuleId: video.id, kidsCanAsk: true } });
    // Categories' Block switches go with it: the seeded Peacock off, one of the household's on.
    const videoCategory = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug: "video" }, include: { domains: true } });
    const videoDomains = videoCategory.domains.map((row) => row.domain);
    await updateUpstreamCategory(videoCategory.id, { domains: [...videoDomains, "tv.example.com"], blockedWebsites: ["tv.example.com"] });
    // Phone alerts belong to this install and its phones: never exported, never imported.
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true, alertsInstallId: "relay-install-1" } });
    const auth = await recoveryAuth();
    const files = readArchive(await downloadedArchive(auth), FILES);
    const manifest = JSON.parse(files.get("manifest.json")!.toString()) as { format: string; appVersion: string; instanceId: string | null };
    expect(manifest).toMatchObject({ format: "familyfi-export", appVersion: APP_VERSION });
    expect(manifest.instanceId).toMatch(/^ff_/);
    expect(files.get("database.dump")?.equals(DUMP)).toBe(true);
    const text = files.get("config.json")!.toString();
    for (const secret of ["Ciphertext", "AuthTag", "abcd", "tokenHash", "edgeToken", "instancePrivateKey", "alerts", "relay-install-1"]) expect(text).not.toContain(secret);
    const before = await householdConfig();
    // Provider settings (issue 606 part B) come back with the columns they mirror, key and all.
    const providerSettingsBefore = await prisma().providerSetting.findMany({ orderBy: { capability: "asc" }, omit: { createdAt: true, updatedAt: true } });
    expect(providerSettingsBefore.map((row) => row.capability)).toEqual(["content_filtering", "discovery", "health", "network_blocking"]);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(before)));
    // Lock DNS is Household protections' Block workarounds, exported with the rules.
    expect(before.household.lockDns).toEqual({ enabled: false, scope: "group", groupIds: [], networkIds: [], blockPrivateRelay: false });
    expect(before.rules.map((rule) => rule.id)).not.toContain("dns");
    expect(before.rules.find((rule) => rule.id === "protections")).toMatchObject({ picks: ["ADVERTISEMENT", "workarounds"], blockPrivateRelay: true, groupIds: [built.child.id] });
    expect(before.groups.find((group) => group.id === built.things.id)?.blockButtonRuleId).toBe(video.id);
    const exported = (slug: string) => before.categories.find((category) => category.slug === slug)!.domains;
    expect(exported("video").filter((row) => "blocked" in row)).toEqual([
      { domain: "peacocktv.com", source: "seed", removed: false, blocked: false },
      { domain: "tv.example.com", source: "user", removed: false, blocked: true },
    ]);
    // A switch the gateway's own domains don't have, and a category no rule can block, carry none.
    expect(exported("homework").some((row) => "blocked" in row)).toBe(false);

    // Undo most of it, as a mistake would, then restore.
    await prisma().rule.deleteMany({ where: { id: { not: "quarantine" } } });
    await prisma().group.deleteMany({ where: { id: { in: [built.child.id, built.things.id] } } });
    await prisma().upstreamCategory.deleteMany({ where: { slug: "homework" } });
    await updateUpstreamCategory(videoCategory.id, { domains: videoDomains, blockedWebsites: ["peacocktv.com"] });
    await prisma().household.update({ where: { id: "default" }, data: { timezone: "UTC", updateScheduleEnabled: false, alertsRelayEnabled: false, assistantMode: "off" } });
    await prisma().account.create({ data: { username: "stranger", displayName: "Stranger", kind: AccountKind.personal, isAdmin: true } });

    await prisma().checkupFinding.create({ data: { key: "private_addresses", check: "private_addresses", details: {}, subject: "x", firstSeenAt: new Date(), lastSeenAt: new Date() } });
    // Lost with the rest: the import writes the gateway to provider settings again (issue 620, PR13),
    // carrying the key stored in the columns.
    await prisma().providerSetting.deleteMany({ where: { capability: { not: "content_filtering" } } });
    // Through the real upload route, as the browser sends it.
    const applied = await uploadedImport(auth, "apply", writeArchive([...files].map(([name, data]) => ({ name, data }))));
    expect(applied.status).toBe(200);
    const { summary, change } = (await applied.json()) as { summary: ImportSummary; change: { changeId: string } };
    expect(change.changeId).toBeTruthy();
    // The old household's checkup goes with it.
    expect(await prisma().checkupFinding.count()).toBe(0);
    expect(summary).toMatchObject({
      counts: { groups: 3, accounts: 1, devices: 3, rules: 4, endpoints: 2 },
      gateway: "imported",
      unifiKey: "kept",
      endpointsNeedingToken: [],
      skippedEndpoints: ["https://quick-words.trycloudflare.com"],
      otherInstallPolicies: false,
    });
    expect(await householdConfig()).toEqual(before);
    // Secrets this install holds stay where they were.
    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(household.unifiKeyLastFour).toBe("abcd");
    expect(await prisma().providerSetting.findMany({ orderBy: { capability: "asc" }, omit: { createdAt: true, updatedAt: true } })).toEqual(providerSettingsBefore);
    expect(household).toMatchObject({ alertsRelayEnabled: false, alertsInstallId: "relay-install-1" });
    const protectedRoute = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { url: "https://familyfi.example.com" } });
    expect(protectedRoute).toMatchObject({ enabled: true, edgeTokenVersion: 1 });
    expect(household).toMatchObject({ assistantMode: "cloudflare", assistantUrl: "https://mcp.example.com", assistantTeamDomain: "household.cloudflareaccess.com", assistantAud: "a".repeat(64) });
    expect(protectedRoute.edgeTokenCiphertext).not.toBeNull();
    expect(await prisma().account.findUnique({ where: { username: "stranger" } })).toBeNull();
  });

  it("previews without changing anything, and on a fresh install asks only for what it lacks", async () => {
    await buildHousehold();
    const archive = await exportArchive();
    await resetDatabase();
    await ensureUpstreamCategories();
    const auth = await recoveryAuth();
    // Through the real upload route: a preview answers with no change.
    const preview = await uploadedImport(auth, "preview", archive);
    expect(preview.status).toBe(200);
    const { summary } = (await preview.json()) as { summary: ImportSummary };
    expect(summary).toMatchObject({
      gateway: "imported",
      unifiKey: "missing",
      endpointsNeedingToken: ["https://familyfi.example.com"],
      otherInstallPolicies: true,
    });
    expect(await prisma().group.count()).toBe(0);

    await imported(auth, archive);
    expect(await prisma().group.count()).toBe(3);
    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(household).toMatchObject({ timezone: "Europe/London", unifiKeyLastFour: null, updateSchedule: "15 3 * * 6" });
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { url: "https://familyfi.example.com" } })).toMatchObject({ enabled: false });
    expect(await prisma().connectionEndpoint.findUnique({ where: { url: "https://quick-words.trycloudflare.com" } })).toBeNull();
    // The parent signs in with the password they had.
    const parent = await prisma().account.findUniqueOrThrow({ where: { username: "parent" } });
    expect(parent.passwordHash).not.toBeNull();
    expect(parent.isAdmin).toBe(true);
  });

  it("keeps the importing administrator, and signs out an account whose password changes", async () => {
    await buildHousehold();
    const archive = await exportArchive();
    const parent = await prisma().account.findUniqueOrThrow({ where: { username: "parent" } });
    await prisma().account.update({ where: { id: parent.id }, data: { passwordHash: await hashPassword("changed-password-1") } });
    await sessionFor("parent");
    await prisma().account.create({ data: { username: "importer", displayName: "Importer", kind: AccountKind.personal, isAdmin: true, passwordHash: await hashPassword("importer-password-1") } });
    // Through the real upload: the route hands on who is signed in as the importer.
    expect((await uploadedImport(await sessionFor("importer"), "apply", archive)).status).toBe(200);
    expect(await prisma().account.findUniqueOrThrow({ where: { username: "importer" } })).toMatchObject({ isAdmin: true });
    const sessions = await prisma().session.findMany({ where: { accountId: parent.id } });
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
  });

  it("lets the importing administrator keep the password they changed since the export, and their session", async () => {
    await buildHousehold();
    const archive = await exportArchive();
    const parent = await prisma().account.findUniqueOrThrow({ where: { username: "parent" } });
    const changed = await hashPassword("changed-password-1");
    await prisma().account.update({ where: { id: parent.id }, data: { passwordHash: changed } });
    await imported(await sessionFor("parent"), archive);
    expect(await prisma().account.findUniqueOrThrow({ where: { id: parent.id } })).toMatchObject({ passwordHash: changed, isAdmin: true });
    const sessions = await prisma().session.findMany({ where: { accountId: parent.id } });
    expect(sessions.some((session) => session.revokedAt === null)).toBe(true);
  });

  it("refuses a paired phone, which is never handed the household or allowed to replace it", async () => {
    await buildHousehold();
    const parent = await prisma().account.findUniqueOrThrow({ where: { username: "parent" } });
    const phone = await prisma().pairedDevice.create({
      data: { displayName: "Parent's iPhone", clientType: "app", scope: "app:full", accountId: parent.id },
    });
    const issued = await createSession({ accountId: parent.id, username: "parent", kind: SessionKind.bearer, deviceId: phone.id });
    const bearer: SessionAuth = { cookie: "", csrf: "", token: issued.raw };
    const archive = await exportArchive();
    for (const response of [
      await exportRoute(request("/api/v1/settings/export", { auth: bearer })),
      await importRequest(bearer, "apply", archive),
    ]) {
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe("browser_session_required");
    }
  });

  it("refuses what FamilyFi did not write, a newer FamilyFi's export, and a missing mode", async () => {
    const auth = await recoveryAuth();
    const garbage = await importRequest(auth, "preview", Buffer.from("not an export"));
    expect(garbage.status).toBe(400);
    expect(((await garbage.json()) as { error: { code: string } }).error.code).toBe("invalid_export");

    await buildHousehold();
    const files = readArchive(await exportArchive(), FILES);
    const manifest = JSON.parse(files.get("manifest.json")!.toString());
    const newer = writeArchive([
      { name: "manifest.json", data: Buffer.from(JSON.stringify({ ...manifest, appVersion: "999.0.0" })) },
      { name: "config.json", data: files.get("config.json")! },
    ]);
    const tooNew = await importRequest(auth, "apply", newer);
    expect(tooNew.status).toBe(409);
    expect(((await tooNew.json()) as { error: { code: string } }).error.code).toBe("export_too_new");

    const config = JSON.parse(files.get("config.json")!.toString());
    config.devices[0].groupId = "no-such-group";
    const dangling = writeArchive([
      { name: "manifest.json", data: files.get("manifest.json")! },
      { name: "config.json", data: Buffer.from(JSON.stringify(config)) },
    ]);
    const refused = await importRequest(auth, "apply", dangling);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toBe("A device names a group the export does not have.");

    expect((await importRequest(auth, "now", newer)).status).toBe(400);
    expect(await prisma().group.count()).toBe(3);
  });

  it("lets the next sync remove this install's old policies and never an administrator's", async () => {
    await configureConnectedHousehold();
    const child = await createFamilyGroup("Betsy");
    await seedDevice({ mac: "02:00:00:00:00:01", groupId: child.id });
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    expect(await runReconcileOnce()).toBe(true);
    const ours = (await prisma().rulePolicy.findMany()).map((row) => row.unifiPolicyId!);
    expect(ours.length).toBeGreaterThan(0);

    const auth = await recoveryAuth();
    await imported(auth, await exportArchive());
    expect(await runReconcileOnce()).toBe(true);
    const onGateway = new Set(client.state.policies.map((policy) => policy.id));
    for (const id of ours) expect(onGateway.has(id)).toBe(false);
    expect(await prisma().rulePolicy.count()).toBe(ours.length);
    expect(onGateway.has(ADMIN_POLICY_ID)).toBe(true);
    expect(client.calls.some((call) => (call.method === "PUT" || call.method === "DELETE") && call.path.includes(ADMIN_POLICY_ID))).toBe(false);
    const device = await prisma().device.findUniqueOrThrow({ where: { mac: "02:00:00:00:00:01" } });
    expect(device).toMatchObject({ groupId: child.id, assignment: AssignmentState.assigned });
  });

  it("still exports the configuration when pg_dump cannot run, and says why", async () => {
    setDatabaseDumpForTests(undefined);
    expect(await dumpDatabase("familyfi-no-such-pg-dump")).toEqual({ data: null, reason: "pg_dump is not installed here." });
    setDatabaseDumpForTests(async () => ({ data: null, reason: "pg_dump failed: server version mismatch" }));
    const files = readArchive(await exportArchive(), FILES);
    expect(files.has("database.dump")).toBe(false);
    expect(JSON.parse(files.get("manifest.json")!.toString()).databaseDump).toEqual({ included: false, reason: "pg_dump failed: server version mismatch" });
  });

  it("keeps a household category whose slug is now built in as its own category", async () => {
    await ensureUpstreamCategories();
    const seed = await prisma().upstreamCategory.findFirstOrThrow({ where: { source: "seed" }, orderBy: { slug: "asc" } });
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString());
    // As an older release that shipped no such seed would have exported it.
    config.categories.push({ slug: seed.slug, label: "Ours", monogram: "OU", source: "user", enabled: true, domains: [{ domain: "ours.example.com", source: "user", removed: false }] });
    config.categories = config.categories.filter((category: { slug: string; source: string }) => !(category.slug === seed.slug && category.source === "seed"));
    await imported(auth, writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    const ours = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug: `${seed.slug}-custom` }, include: { domains: true } });
    expect(ours).toMatchObject({ source: "user", label: "Ours" });
    expect(ours.domains.map((domain) => domain.domain)).toEqual(["ours.example.com"]);
    const seeded = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug: seed.slug }, include: { domains: true } });
    expect(seeded).toMatchObject({ source: "seed", label: seed.label });
    expect(seeded.domains.some((domain) => domain.domain === "ours.example.com")).toBe(false);
  });

  it("imports a schedule exported with no days as off, on Sunday, since cron needs a day", async () => {
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString());
    config.household.autoUpdate = { enabled: true, days: [], time: "04:30" };
    // Import re-arms the DNS check, whose catch-up would otherwise sweep into the next test.
    config.household.resolver.probeEnabled = false;
    await imported(auth, writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ updateScheduleEnabled: false, updateSchedule: "30 4 * * 0" });
  });

  it("imports an export from before Lock DNS with Household protections holding nothing", async () => {
    const built = await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString());
    delete config.household.lockDns;
    config.rules = config.rules.filter((rule: { id: string }) => rule.id !== "protections");
    await imported(auth, writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    const protections = await prisma().rule.findUniqueOrThrow({ where: { id: "protections" }, include: { groups: true } });
    expect([protections.enabled, protections.picks, protections.groups]).toEqual([true, [], []]);
    expect(await prisma().rule.count({ where: { id: "dns" } })).toBe(0);
    expect(await prisma().group.findUnique({ where: { id: built.child.id } })).not.toBeNull();
  });

  it("imports an export from before Household protections with Lock DNS carried into Block workarounds", async () => {
    const built = await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString());
    config.household.lockDns = { enabled: true, scope: "group", groupIds: [built.child.id], networkIds: [], blockPrivateRelay: true };
    config.rules = config.rules.filter((rule: { id: string }) => rule.id !== "protections");
    for (const rule of config.rules) delete rule.blockPrivateRelay;
    await imported(auth, writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    const protections = await prisma().rule.findUniqueOrThrow({ where: { id: "protections" }, include: { groups: true } });
    expect([protections.picks, protections.blockPrivateRelay, protections.groups.map((link) => link.groupId)]).toEqual([["workarounds"], true, [built.child.id]]);
    expect(await prisma().rule.count({ where: { id: "dns" } })).toBe(0);
  });

  it("refuses Block workarounds or Private Relay on any rule but Household protections", async () => {
    await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString());
    const own = config.rules.find((rule: { id: string; kind: string }) => rule.id !== "protections" && rule.id !== "countries");
    own.blockPrivateRelay = true;
    const refused = await importRequest(auth, "preview", writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/Only Household protections blocks workarounds/);
  });

  it("reads Setup's steps again after an import, so a step skipped for the old household comes back", async () => {
    await buildHousehold();
    const auth = await recoveryAuth();
    const archive = await exportArchive();
    await prisma().household.update({ where: { id: "default" }, data: { setupSteps: { phone: "skipped", logins: "skipped" } } });
    await imported(auth, archive);
    // Its devices came in groups, so a guest's device left Unassigned doesn't hold Setup's devices step.
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).setupSteps).toEqual({ devices: "done" });
  });

  it("refuses a rule or resolver the API would refuse, before changing anything", async () => {
    await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    type Editable = HouseholdConfig & { rules: Array<HouseholdConfig["rules"][number] & Record<string, unknown>> };
    const edited = (change: (config: Editable) => void) => {
      const config = JSON.parse(files.get("config.json")!.toString());
      change(config);
      return writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]);
    };
    const before = await householdConfig();
    for (const [archive, message] of [
      [edited((config) => (bedtime(config).windows[0].end = bedtime(config).windows[0].start)), /Bedtime.*cannot be imported/],
      [edited((config) => (bedtime(config).windows = [])), /needs at least one window/],
      [edited((config) => config.rules.push({ ...bedtime(config), id: "website", name: "Sites", kind: "domain", mode: "always", domains: [], windows: [] })), /Add at least one website/],
      [edited((config) => (config.household.resolver.dohUrl = "http://dns.example.com/dns-query")), /must start with https/],
    ] as const) {
      const response = await importRequest(auth, "preview", archive);
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { message: string } }).error.message).toMatch(message);
    }
    expect(await householdConfig()).toEqual(before);
  });

  it("restores its own export after a login's group stopped being an adult, dropping only that link", async () => {
    await buildHousehold();
    const parent = await prisma().account.findUniqueOrThrow({ where: { username: "parent" } });
    // The groups API changes a role without touching the login linked to the group.
    await prisma().group.update({ where: { id: parent.groupId! }, data: { familyRole: FamilyRole.teen } });
    const auth = await recoveryAuth();
    await imported(auth, await exportArchive());
    expect(await prisma().account.findUniqueOrThrow({ where: { username: "parent" } })).toMatchObject({ groupId: null, isAdmin: true });
  });

  it("revokes the agents linked through a team the imported household no longer signs assistants in with", async () => {
    await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString()) as HouseholdConfig;
    config.household.assistant = { mode: "devices", url: null, teamDomain: null, aud: null };
    const agent = await prisma().pairedDevice.create({ data: { displayName: "Claude", clientType: "agent", scope: "agent:rulesOnly" } });
    const sealed = { refreshTokenCiphertext: SECRET_BYTES, refreshTokenIv: SECRET_BYTES, refreshTokenAuthTag: SECRET_BYTES };
    await prisma().cloudflareAccessIdentity.create({ data: { teamDomain: "household.cloudflareaccess.com", subject: "person-1", deviceId: agent.id, ...sealed } });
    await imported(auth, writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: agent.id } })).revokedAt).not.toBeNull();
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);
  });

  it("brings an assistant address from a route in an export made before Pair Agent in as Cloudflare Access", async () => {
    await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const config = JSON.parse(files.get("config.json")!.toString()) as HouseholdConfig;
    delete config.household.assistant;
    const route = config.endpoints.find((endpoint) => endpoint.url === "https://familyfi.example.com")!;
    route.assistant = { url: "https://old-mcp.example.com", teamDomain: "household", aud: "B".repeat(64) };
    await prisma().household.update({ where: { id: "default" }, data: { assistantMode: "off" } });
    await imported(auth, writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]));
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({
      assistantMode: "cloudflare",
      assistantUrl: "https://old-mcp.example.com",
      assistantTeamDomain: "household.cloudflareaccess.com",
      assistantAud: "b".repeat(64),
    });
  });

  it("refuses a route or a network rule the API would refuse, against what the import keeps", async () => {
    await buildHousehold();
    const auth = await recoveryAuth();
    const files = readArchive(await exportArchive(), FILES);
    const edited = (change: (config: HouseholdConfig) => void) => {
      const config = JSON.parse(files.get("config.json")!.toString()) as HouseholdConfig;
      change(config);
      return writeArchive([{ name: "manifest.json", data: files.get("manifest.json")! }, { name: "config.json", data: Buffer.from(JSON.stringify(config)) }]);
    };
    const refusals: [Buffer, RegExp][] = [
      [edited((config) => config.endpoints.push({ url: "http://198.51.100.7:7001/path", kind: "own", transport: "lan", trustMode: "system", spkiSha256: null, priority: 9, enabled: true, edgeAuth: "none" })), /route http:\/\/198\.51\.100\.7:7001\/path cannot be imported/],
      [edited((config) => config.endpoints.push({ url: "https://pinned.example.com", kind: "own", transport: "lan", trustMode: "pinned", spkiSha256: null, priority: 9, enabled: true, edgeAuth: "none" })), /SPKI/],
      [edited((config) => (config.household.assistant = { mode: "cloudflare", url: "https://mcp2.example.com", teamDomain: "household.cloudflareaccess.com", aud: "nope" })), /Remote access for AI assistants is not valid/],
      // The assistants' hostname may not be one a route the household runs uses.
      [edited((config) => (config.household.assistant = { mode: "myDomain", url: "https://familyfi.example.com", teamDomain: null, aud: null })), /Remote access for AI assistants is not valid/],
    ];
    for (const [archive, message] of refusals) {
      const response = await importRequest(auth, "preview", archive);
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { message: string } }).error.message).toMatch(message);
    }

    // This install keeps its own gateway (its key is for another console), so a network rule is
    // checked against the networks it manages, not the export's.
    await prisma().household.update({ where: { id: "default" }, data: { unifiConsoleId: "another-console", unifiManageAllNetworks: false, unifiManagedNetworkIds: ["here"] } });
    const network = edited((config) => {
      config.household.unifi.manageAllNetworks = false;
      config.household.unifi.managedNetworkIds = ["there"];
      config.rules.push({ ...bedtime(config), id: "network-rule", name: "Guest Wi-Fi", kind: "domain", scope: "network", networkIds: ["there"], groupIds: [], mode: "always", windows: [], domains: ["games.example.com"] });
    });
    const kept = await importRequest(auth, "preview", network);
    expect(kept.status).toBe(400);
    expect(((await kept.json()) as { error: { message: string } }).error.message).toMatch(/Guest Wi-Fi.*Unmanaged network id: there/);

    // Lock DNS on whole networks is checked the same way.
    const lockDns = edited((config) => {
      config.household.unifi.manageAllNetworks = false;
      config.household.unifi.managedNetworkIds = ["there"];
      config.household.lockDns = { enabled: true, scope: "network", groupIds: [], networkIds: ["there"], blockPrivateRelay: false };
    });
    const refused = await importRequest(auth, "preview", lockDns);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/Lock DNS.*Unmanaged network id: there/);
  });

  it("leaves out a database dump that would make the export too large to import back", async () => {
    setDatabaseDumpForTests(async () => ({ data: Buffer.alloc(IMPORT_MAX_BYTES) }));
    const archive = await exportArchive();
    const files = readArchive(archive, FILES);
    expect(files.has("database.dump")).toBe(false);
    expect(JSON.parse(files.get("manifest.json")!.toString()).databaseDump).toMatchObject({ included: false });
    expect((await importRequest(await recoveryAuth(), "preview", archive)).status).toBe(200);
  });
});
