/**
 * What a German reader gets in every field whose text follows the request's language.
 * `saved-errors.test.ts` covers what is saved, and what other readers get; here the words are the real ones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getChange } from "@/app/api/v1/changes/[id]/route";
import { GET as getCheckup } from "@/app/api/v1/checkup/route";
import { GET as getConnection } from "@/app/api/v1/connection/route";
import { POST as checkEndpoint } from "@/app/api/v1/connection/endpoints/[id]/check/route";
import { GET as getGroupResolver } from "@/app/api/v1/groups/[id]/resolver/route";
import { GET as getGroup } from "@/app/api/v1/groups/[id]/route";
import { GET as getHealth } from "@/app/api/v1/health/route";
import { GET as getUnifi } from "@/app/api/v1/settings/unifi/route";
import { POST as testUnifi } from "@/app/api/v1/settings/unifi/test/route";
import { GET as getUpdates } from "@/app/api/v1/settings/update/route";
import { POST as retrySync } from "@/app/api/v1/sync/retry/route";
import { GET as getSync } from "@/app/api/v1/sync/route";
import { GET as listCategories } from "@/app/api/v1/upstream/categories/route";
import { GET as listChecks } from "@/app/api/v1/upstream/checks/route";
import { GET as getResolver } from "@/app/api/v1/upstream/resolver/route";
import { say } from "@/i18n/message";
import { runCheckup } from "@/server/checkup";
import { prisma } from "@/server/db";
import { MessageError } from "@/server/message-error";
import { runReconcileOnce, setReconcileClientForTests, syncClient } from "@/server/reconciliation";
import { DEV_MOCK_API_KEY, DEV_MOCK_BASE_URL, DEV_MOCK_ROGUE_POLICY_ID, createFixtureUnifiClient, getSharedDevMockClient, resetDevMockClientForTests } from "@/server/unifi/dev-mock";
import { UnifiConfigError, UnifiHttpError } from "@/server/unifi/errors";
import { refreshUpdateCheck } from "@/server/update-check";
import { plainDnsResolver } from "@/server/upstream/plain-dns";
import { probeCategory } from "@/server/upstream/probe";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { APP_VERSION } from "@/lib/version";
import { INTERNAL_NETWORK, IOT_NETWORK, configureConnectedHousehold, createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { pairingAdminAuth } from "../helpers/pairing";

let auth: SessionAuth;
const ask = (path: string, init: RequestInit = {}) => request(path, { ...init, auth, headers: { "content-type": "application/json", "accept-language": "de" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** The answer, which says it is in German. */
async function german<T>(response: Response, status = 200): Promise<T> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-language")).toBe("de");
  return (await response.json()) as T;
}

const KEY_REJECTED =
  "UniFi nimmt den API-Schlüssel von FamilyFi nicht mehr an. Erstelle in UniFi Network unter Settings › Control Plane › Integrations einen neuen und füge ihn in den Einstellungen von FamilyFi im Web unter „Gateway“ ein.";

describe("answers to a German reader", () => {
  beforeEach(async () => {
    // German is still a draft, offered outside production.
    vi.stubEnv("FAMILYFI_MODE", "dev");
    resetDevMockClientForTests();
    await resetDatabase();
    await configureConnectedHousehold();
    auth = await pairingAdminAuth();
  });
  afterEach(() => {
    setReconcileClientForTests(undefined);
    resetDevMockClientForTests();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("refuses in German, with the help link's label too", async () => {
    vi.spyOn(getSharedDevMockClient(), "listSites").mockRejectedValue(new UnifiHttpError(401, "GET", "/v1/sites", "Unauthorized"));
    const response = await testUnifi(ask("/api/v1/settings/unifi/test", { method: "POST", body: JSON.stringify({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL }) }));
    const { error } = await german<{ error: { message: string; link: { label: string } } }>(response, response.status);
    expect(response.ok).toBe(false);
    expect(error.message).toBe("UniFi hat diesen API-Schlüssel nicht angenommen. Prüfe, ob du ihn ganz kopiert hast, oder erstelle in UniFi Network unter Settings › Control Plane › Integrations einen neuen.");
    expect(error.link.label).toBe("Hilfe beim Verbinden deines Gateways");
  });

  it("says a group's status in German", async () => {
    const group = await prisma().group.create({ data: { name: "Betsy", kind: "family", familyRole: "child" } });
    const pause = await prisma().rule.create({ data: { name: "Pause", kind: "internet", systemGroupId: group.id, groups: { create: { groupId: group.id } } } });
    expect(pause.enabled).toBe(true);
    const answer = await german<{ group: { status: { line: string } } }>(await getGroup(ask(`/api/v1/groups/${group.id}?include=status`), params(group.id)));
    expect(answer.group.status.line).toBe("Bis du es freigibst");
  });

  it("says why a sync failed in German, wherever it is shown", async () => {
    const group = await createFamilyGroup("Betsy");
    const client = createFixtureUnifiClient();
    vi.spyOn(client, "listZones").mockRejectedValue(new UnifiHttpError(401, "GET", "/v1/sites/s/firewall/zones", "Unauthorized"));
    setReconcileClientForTests(client);
    const { change } = (await (await retrySync(ask("/api/v1/sync/retry", { method: "POST" }))).json()) as { change: { changeId: string } };
    await runReconcileOnce();
    const sync = await german<{ issues: { groupId: string; message: string }[]; lastRun: { error: string } }>(await getSync(ask("/api/v1/sync")));
    expect(sync.lastRun.error).toBe(KEY_REJECTED);
    expect(sync.issues.find((issue) => issue.groupId === group.id)!.message).toBe("Betsy hat keine zugewiesenen Geräte, deshalb lassen sich keine UniFi-Richtlinien erstellen.");
    expect((await german<{ change: { error: string } }>(await getChange(ask(`/api/v1/changes/${change.changeId}`), params(change.changeId)))).change.error).toBe(KEY_REJECTED);
    const connection = await german<{ unifi: { error: string }; lastChange: { error: string } }>(await getConnection(ask("/api/v1/connection")));
    expect([connection.unifi.error, connection.lastChange.error]).toEqual([KEY_REJECTED, KEY_REJECTED]);
    expect((await german<{ unifi: { connectionError: string } }>(await getUnifi(ask("/api/v1/settings/unifi")))).unifi.connectionError).toBe(KEY_REJECTED);
  });

  it("says in German that no gateway is connected", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { unifiSiteId: null } });
    const health = await german<{ gateway: { devicesError: string } }>(await getHealth(ask("/api/v1/health?gateway=true")));
    expect(health.gateway.devicesError).toBe("Verbinde zuerst eine UniFi-Konsole.");
  });

  it("says why a route didn't answer in German", async () => {
    const route = await prisma().connectionEndpoint.create({ data: { url: "https://127.0.0.1:1", transport: "lan", kind: "own" } });
    const answer = await german<{ reachability: { message: string } }>(await checkEndpoint(ask(`/api/v1/connection/endpoints/${route.id}/check`, { method: "POST" }), params(route.id)));
    expect(answer.reachability.message).toBe("Unter 127.0.0.1:1 hat nichts die Verbindung angenommen.");
  });

  it("writes Checkup's findings, a leftover's built-in rule and its own failure in German", async () => {
    type Checkup = { checkup: { error: string | null; findings: { check: string; message: { text: string }; details: { policies?: { copyOf?: string }[] } }[] } };
    const checkup = async (client: ReturnType<typeof createFixtureUnifiClient>) => {
      setReconcileClientForTests(client);
      const row = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
      await runCheckup(row, syncClient(row));
      return (await german<Checkup>(await getCheckup(ask("/api/v1/checkup")))).checkup;
    };
    const client = createFixtureUnifiClient({ friendlyNames: true });
    setReconcileClientForTests(client);
    await runReconcileOnce();
    const quarantine = await prisma().appPolicy.findFirstOrThrow({ where: { ownerScope: "quarantine" } });
    client.state.policies.find((policy) => policy.id === DEV_MOCK_ROGUE_POLICY_ID)!.name = client.state.policies.find((policy) => policy.id === quarantine.unifiPolicyId)!.name;
    const leftover = (await checkup(client)).findings.find((finding) => finding.check === "leftover_policies")!;
    expect(leftover.details.policies![0]!.copyOf).toBe("Quarantäne");
    expect(leftover.message.text).toBe("Eine alte Richtlinie von FamilyFi ist noch auf deinem Gateway");
    // The same policy, now a group's whose group is gone.
    const { connectionIdentity, siteId, zoneId, unifiPolicyId } = quarantine;
    await prisma().appPolicy.deleteMany();
    await prisma().appPolicy.create({ data: { connectionIdentity, siteId, zoneId, unifiPolicyId, ipVersion: "dual", desiredFingerprint: "x", desiredRevision: 1, ownerScope: "group" } });
    expect((await checkup(client)).findings.find((finding) => finding.check === "leftover_policies")!.details.policies![0]!.copyOf).toBe("eine Gruppe");
    vi.spyOn(client, "listZones").mockRejectedValue(new UnifiConfigError(say("errors.unifiNotConfigured")));
    expect((await checkup(client)).error).toBe("UniFi ist nicht eingerichtet.");
  });

  it("says why an update failed in German", async () => {
    await refreshUpdateCheck({ fetchImpl: async () => new Response(JSON.stringify([{ tag_name: `v${APP_VERSION}` }])) });
    await prisma().household.update({ where: { id: "default" }, data: { updateRequestedAt: new Date(Date.now() - 31 * 60_000), updateTargetVersion: "999.0.0", updateStatus: "requested" } });
    const updates = await german<{ lastRun: { error: string } }>(await getUpdates(ask("/api/v1/settings/update")));
    expect(updates.lastRun.error).toBe("Watchtower hat innerhalb von 30 Minuten kein Ergebnis gemeldet.");
  });

  it("names FamilyFi's categories in German, and says what a check costs and why it saw nothing", async () => {
    await ensureUpstreamCategories();
    const key = Buffer.from([1]);
    await prisma().household.update({ where: { id: "default" }, data: { dohUrl: null, unifiKeyCiphertext: key, unifiKeyIv: key, unifiKeyAuthTag: key } });
    const networks = new Map(getSharedDevMockClient().state.networks.map((network) => [network.id, network]));
    networks.get(INTERNAL_NETWORK)!.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER", dnsServerIpAddressesOverride: ["192.0.2.53"] };
    networks.get(IOT_NETWORK)!.enabled = false;
    const group = await createFamilyGroup("Betsy");
    await seedDevice({ mac: "02:00:00:00:02:01", groupId: group.id, networkId: IOT_NETWORK });
    // One the family made and named like a built-in one keeps its name.
    await prisma().upstreamCategory.create({ data: { slug: "our-social", label: "Social", monogram: "OUR", source: "user" } });
    const adult = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug: "adult" } });
    await probeCategory(adult.id, { dnsResolver: (server) => plainDnsResolver({ server, timeoutMs: 50, exchange: async () => Promise.reject(new MessageError(say("errors.dnsUdpTimeout"))) }) });

    const { categories } = await german<{ categories: { slug: string; label: string; costNote: string }[] }>(await listCategories(ask("/api/v1/upstream/categories")));
    const labels = new Map(categories.map((category) => [category.slug, category.label]));
    expect([labels.get("adult"), labels.get("social"), labels.get("our-social")]).toEqual(["Erotik", "Soziale Medien", "Social"]);
    expect(categories.find((category) => category.slug === "our-social")!.costNote).toBe("Ein ganzer Durchlauf dauert etwa 0 s.");

    const off = "Das Netzwerk ist ausgeschaltet.";
    type Check = { groupId: string | null; label: string; networks: { id: string; error: string | null; servers: { error: string | null }[] }[] };
    const { checks } = await german<{ checks: Check[] }>(await listChecks(ask("/api/v1/upstream/checks")));
    const check = checks.find((each) => each.groupId === null)!;
    expect(check.label).toBe("Erotik");
    expect(check.networks.find((network) => network.id === IOT_NETWORK)!.error).toBe(off);
    expect(check.networks.find((network) => network.id === INTERNAL_NETWORK)!.servers[0]!.error).toBe("Zeitüberschreitung bei DNS über UDP.");

    type Resolver = { resolver: { reason: string | null; networks: { id: string; reason: string | null }[] } };
    for (const response of [await getResolver(ask("/api/v1/upstream/resolver")), await getGroupResolver(ask(`/api/v1/groups/${group.id}/resolver`), params(group.id))]) {
      const { resolver } = await german<Resolver>(response);
      expect(resolver.reason).toBe(off);
      expect(resolver.networks.find((network) => network.id === IOT_NETWORK)!.reason).toBe(off);
    }
  });
});
