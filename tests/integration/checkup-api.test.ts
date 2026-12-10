/**
 * Recommended protection and the network checkup (#251): the checkup reads what sync read plus the
 * Wi-Fi networks, never writes to the gateway, keeps a dismissal while the finding is about the same
 * thing, and Block countries is a built-in rule enforced through UniFi's region filter.
 */
import { setSetupDeclarationsForTests } from "@/server/plugins/limits";
import { UNIFI_NETWORK_BLOCKING } from "@/server/plugins/unifi/network-blocking";
import { NEXTDNS_DECLARATION } from "@/server/filters/plugins/nextdns/plugin";
import { appliedSteering } from "@/server/plugins/steering";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type AddressInfo } from "node:net";
import { FamilyRole, GroupKind } from "@prisma/client";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { PATCH as patchRuleRoute } from "@/app/api/v1/rules/[id]/route";
import { checkupState, dismissFinding } from "@/server/checkup";
import { runCheckupNow } from "@/server/checkup-run";
import { unblockGroup as unblockGroupFn } from "@/server/group-unblock";
import { createGroup as createGroupFn, deleteGroup as deleteGroupFn } from "@/server/groups";
import { deleteRule as deleteRuleFn, switchRule, updateRule } from "@/server/rule-lifts";
import { listRules, RuleUpdateBody } from "@/server/rules";
import { syncStatus } from "@/server/sync-status";
import { setHomeUrl } from "@/server/connection-endpoints";
import { checkupMessage, type CheckupState } from "@/lib/checkup";
import type { Rule } from "@/lib/rules";
import { APP_VERSION } from "@/lib/version";
import { prisma } from "@/server/db";
import { refreshUpdateCheck } from "@/server/update-check";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { createFixtureUnifiClient } from "@/server/unifi/dev-mock";
import type { MockUnifiClient } from "@/server/unifi/mock";
import { answered } from "../helpers/answered";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { adminSession } from "../helpers/session";
import { configureConnectedHousehold, resetDatabase } from "../helpers/db";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";

async function signedIn(): Promise<SessionAuth> {
  const response = await login(
    request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }),
    }),
  );
  expect(response.status).toBe(200);
  return authFromLogin(response);
}

const json = { "content-type": "application/json" };

/** Who the cases act as: set for each test, once the database is reset. */
let session: Awaited<ReturnType<typeof adminSession>>;

async function checkup(): Promise<CheckupState> {
  const response = await answered("GET /api/v1/checkup", async () => ({ checkup: await checkupState() }));
  expect(response.status).toBe(200);
  return ((await response.json()) as { checkup: CheckupState }).checkup;
}

const checkNow = () => answered("POST /api/v1/checkup/run", async () => ({ checkup: await runCheckupNow() }));

const dismiss = (id: string, dismissed: boolean) =>
  answered("PATCH /api/v1/checkup/findings/{id}", async () => ({ checkup: await dismissFinding(id, dismissed) }));

async function problems(): Promise<number> {
  return ((await (await answered("GET /api/v1/sync", () => syncStatus())).json()) as { checkupProblems: number }).checkupProblems;
}

async function rules(): Promise<Rule[]> {
  return ((await (await answered("GET /api/v1/rules", async () => ({ rules: await listRules() }))).json()) as { rules: Rule[] }).rules;
}

/** Changes a rule. A body the request schema refuses goes through the route, whose refusal that is. */
async function patchRule(id: string, body: object): Promise<Response> {
  const parsed = RuleUpdateBody.safeParse(body);
  if (parsed.success) return answered("PATCH /api/v1/rules/{id}", () => updateRule(session, id, parsed.data));
  return patchRuleRoute(request(`/api/v1/rules/${id}`, { method: "PATCH", auth: await signedIn(), headers: json, body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });
}

const patchCountries = (body: object) => patchRule("countries", body);
const createGroup = (name: string) =>
  answered("POST /api/v1/groups", () => createGroupFn({ kind: GroupKind.things, name }), 201);

const checks = (state: CheckupState) => state.findings.map((finding) => finding.check);

describe("network checkup", () => {
  let client: MockUnifiClient;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    session = await adminSession();
    // The mock household's gateway: Sonos wired and on Wi-Fi, two private addresses, mDNS off on IoT.
    client = createFixtureUnifiClient({ friendlyNames: true });
    setReconcileClientForTests(client);
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    setSetupDeclarationsForTests(undefined);
    vi.restoreAllMocks();
  });

  it("names a rule the setup can no longer enforce, and keeps the rule (issue 618)", async () => {
    const kids = ((await (await createGroup("Kids")).json()) as { group: { id: string } }).group;
    expect((await patchCountries({ enabled: true, groupIds: [kids.id] })).status).toBe(200);
    setSetupDeclarationsForTests({ network_blocking: { ...UNIFI_NETWORK_BLOCKING, entryKinds: ["everything", "address", "port"] }, content_filtering: undefined });
    await checkNow();
    const finding = (await checkup()).findings.find((item) => item.check === "rule_unenforceable")!;
    expect(finding).toMatchObject({
      id: "rule_unenforceable:countries",
      kind: "problem",
      details: { rules: [{ id: "countries", name: "Block countries" }], reasons: [{ code: "not_in_setup", text: "Nothing in your setup can block countries." }] },
      message: { key: "checkup.rule_unenforceable", text: "Block countries can’t be enforced" },
    });
    expect((await rules()).find((rule) => rule.id === "countries")).toMatchObject({ enabled: true, enforceable: false });
    // Back on a setup that can, the finding goes.
    setSetupDeclarationsForTests(undefined);
    await checkNow();
    expect((await checkup()).findings.some((item) => item.check === "rule_unenforceable")).toBe(false);
  });

  it("calls a group steered only once a sync steered it, and otherwise names it in Checkup (issue 620, PR16)", async () => {
    const kids = ((await (await createGroup("Kids")).json()) as { group: { id: string } }).group;
    // NextDNS answers DNS; UniFi's provider can't steer yet, so a sync steers nothing.
    setSetupDeclarationsForTests({ network_blocking: UNIFI_NETWORK_BLOCKING, content_filtering: NEXTDNS_DECLARATION });
    await runReconcileOnce();
    expect(appliedSteering()).toEqual({ groups: new Set(), allNetworks: false });
    expect((await prisma().group.findUniqueOrThrow({ where: { id: kids.id } })).protection).toBe("unknown");
    await checkNow();
    const finding = (await checkup()).findings.find((item) => item.check === "dns_not_steered")!;
    expect(finding).toMatchObject({ kind: "problem", details: { groups: expect.arrayContaining([{ id: kids.id, name: "Kids" }]) } });
    // A group's own DNS-over-HTTPS address is set by hand, so Checkup leaves it out.
    await prisma().group.update({ where: { id: kids.id }, data: { dohOverrideUrl: "https://dns.example/dns-query" } });
    await checkNow();
    expect((await checkup()).findings.find((item) => item.check === "dns_not_steered")?.details.groups ?? []).not.toContainEqual({ id: kids.id, name: "Kids" });
    // UniFi's own filter sees every lookup that crosses the gateway, so the finding goes.
    setSetupDeclarationsForTests(undefined);
    await checkNow();
    expect((await checkup()).passed).toContain("dns_not_steered");
  });

  it("says CyberSecure isn't active while UniFi CyberSecure is chosen on a gateway without it, and drops it on switching back (issue 620)", async () => {
    const choose = (providerId: string) =>
      prisma().providerSetting.update({ where: { householdId_capability: { householdId: "default", capability: "content_filtering" } }, data: { providerId } });
    client.state.signatureType = "ET";
    await choose("familyfi.unifi-cybersecure");
    await checkNow();
    expect((await checkup()).findings.find((item) => item.check === "cybersecure_inactive")).toMatchObject({
      kind: "problem",
      message: { key: "checkup.cybersecure_inactive", text: "CyberSecure isn’t active on your gateway" },
    });
    // With the subscription the check passes; with UniFi chosen there is nothing to check, so the finding goes.
    client.state.signatureType = "ETPRO";
    await checkNow();
    expect((await checkup()).passed).toContain("cybersecure_inactive");
    client.state.signatureType = "ET";
    await checkNow();
    await choose("familyfi.unifi");
    await checkNow();
    const state = await checkup();
    expect(state.findings.some((item) => item.check === "cybersecure_inactive")).toBe(false);
    expect(state.passed).not.toContain("cybersecure_inactive");
  });

  it("runs after a sync, from what it read and the Wi-Fi networks, and writes nothing to the gateway", async () => {
    expect((await checkup()).ranAt).toBeNull();
    await runReconcileOnce();
    const state = await checkup();
    expect(state.ranAt).not.toBeNull();
    expect(state.error).toBeNull();
    expect(checks(state)).toEqual(["leftover_policies", "private_addresses", "wifi_multicast", "sonos_mdns", "sonos_mixed", "casting_mdns", "dns_override"]);
    // Nothing is in a Things group yet, so no Wi-Fi carries smart-home devices.
    expect(state.passed).toEqual(["gateway_drift", "rule_unenforceable", "dns_not_steered", "smart_home_wifi", "unmanaged_networks", "update_tag", "familyfi_computer", "me_phone_network"]);
    const privates = state.findings.find((finding) => finding.check === "private_addresses")!;
    expect(privates.details.devices?.map((device) => device.name)).toEqual(["Galaxy S24", "Melinda's iPhone"]);
    // Every finding carries its words, for an app too old to know its check.
    expect(privates.message).toEqual(checkupMessage(privates));
    expect(privates.message.key).toBe("checkup.private_addresses");
    // Sonos wired and on Wi-Fi, DNS and casting are notes, which the badge never counts. The fixture
    // gateway carries one policy named like FamilyFi's that no record claims: a leftover.
    expect(await problems()).toBe(4);
    // The checkup's reads are GETs; every write of the pass is a firewall policy.
    expect(client.calls.filter((call) => call.method !== "GET").every((call) => call.path.includes("/firewall/policies"))).toBe(true);
    expect(client.calls.some((call) => call.path.endsWith("/wifi/broadcasts"))).toBe(true);
    // The house's Wi-Fi names, which phones match to tell which of a family's houses they are at.
    const names = client.state.wifiBroadcasts.filter((wifi) => wifi.enabled).map((wifi) => wifi.name);
    expect(names.length).toBeGreaterThan(0);
    const stored = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(stored.wifiNames).toEqual([...new Set(names)].sort());
    // And its networks' address ranges, for the same.
    expect(stored.networkSubnets.length).toBeGreaterThan(0);
    for (const subnet of stored.networkSubnets) expect(subnet).toMatch(/^\d+\.\d+\.\d+\.\d+\/\d+$/);
  });

  it("finds a home port that refuses FamilyFi itself, and passes once it answers", async () => {
    // A port nothing listens on, as on a host whose Compose file from before 2.2 doesn't publish it.
    const server = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.stubEnv("FAMILYFI_HOME_PORT", String(port));
    try {
      await setHomeUrl("http://127.0.0.1:7001");
      await checkNow();
      const closed = (await checkup()).findings.find((finding) => finding.check === "home_port");
      expect(closed).toMatchObject({ kind: "problem", details: { homePort: `127.0.0.1:${port}` } });
      expect(closed!.message).toEqual(checkupMessage(closed!));

      // Home Assistant publishes the app's ports from its own settings, so the check stays out of it there.
      vi.stubEnv("FAMILYFI_HOME_ASSISTANT_APP", "1");
      await checkNow();
      expect(checks(await checkup())).toContain("home_port");
      const skipped = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
      expect(skipped.checkupSkipped).toContain("home_port");
      vi.stubEnv("FAMILYFI_HOME_ASSISTANT_APP", "");

      const open = createServer((socket) => socket.end());
      await new Promise<void>((resolve) => open.listen(port, "127.0.0.1", resolve));
      try {
        await checkNow();
        const state = await checkup();
        expect(checks(state)).not.toContain("home_port");
        expect(state.passed).toContain("home_port");
      } finally {
        await new Promise<void>((resolve) => open.close(() => resolve()));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("runs at most once an interval from sync, and at once on Check now", async () => {
    await runReconcileOnce();
    const first = (await checkup()).ranAt;
    await runReconcileOnce();
    expect((await checkup()).ranAt).toBe(first);
    const response = await checkNow();
    expect(response.status).toBe(200);
    expect(((await response.json()) as { checkup: CheckupState }).checkup.ranAt).not.toBe(first);
  });

  it("keeps a dismissal whenever the finding is about the same devices, and brings it back while they differ", async () => {
    await runReconcileOnce();
    const response = await dismiss("private_addresses", true);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { checkup: CheckupState }).checkup.findings.find((finding) => finding.id === "private_addresses")?.dismissed).toBe(true);
    expect(await problems()).toBe(3);

    await checkNow();
    expect((await checkup()).findings.find((finding) => finding.id === "private_addresses")?.dismissed).toBe(true);

    // A new phone with a private address: the finding is about something new, so it shows again.
    client.state.clients.push({ id: "44444444-4444-4444-8444-000000000999", name: "New Pixel", type: "WIRELESS", macAddress: "0a:00:00:00:0f:01", ipAddress: "192.0.2.199" });
    await runReconcileOnce();
    await checkNow();
    const again = (await checkup()).findings.find((finding) => finding.id === "private_addresses");
    expect(again?.dismissed).toBe(false);
    expect(again?.details.devices?.map((device) => device.name)).toContain("New Pixel");

    // The phone goes again: the finding is back to what was dismissed, so it is dismissed again.
    client.state.clients.pop();
    await prisma().device.delete({ where: { mac: "0a:00:00:00:0f:01" } });
    await checkNow();
    expect((await checkup()).findings.find((finding) => finding.id === "private_addresses")?.dismissed).toBe(true);

    expect((await dismiss("private_addresses", false)).status).toBe(200);
    expect((await dismiss("missing", true)).status).toBe(404);
  });

  it("keeps the Sonos note marked intended while speakers sleep or the mix goes, and shows it when a speaker moves", async () => {
    await runReconcileOnce();
    expect((await dismiss("sonos_mixed", true)).status).toBe(200);
    const sonosMixed = async () => (await checkup()).findings.find((finding) => finding.id === "sonos_mixed");
    const listed = (name: string) => client.state.clients.find((row) => row.name === name)!;
    const kitchen = listed("Kitchen Sonos Era 100");
    const bedroom = listed("Bedroom Sonos One");
    const away = (row: typeof kitchen) => client.state.clients.splice(client.state.clients.indexOf(row), 1);

    // A speaker on Wi-Fi goes to sleep: it is off the network, which is no change to the setup.
    away(kitchen);
    await runReconcileOnce();
    await checkNow();
    expect(await sonosMixed()).toMatchObject({ dismissed: true });
    expect((await sonosMixed())?.details.devices?.map((device) => device.name)).not.toContain("Kitchen Sonos Era 100");

    // Both go: no speaker on Wi-Fi, so no note. Back again, it is still marked intended.
    away(bedroom);
    await runReconcileOnce();
    await checkNow();
    expect(await sonosMixed()).toBeUndefined();
    expect((await checkup()).passed).toContain("sonos_mixed");
    expect((await dismiss("sonos_mixed", false)).status).toBe(404);
    client.state.clients.push(kitchen, bedroom);
    await runReconcileOnce();
    await checkNow();
    expect(await sonosMixed()).toMatchObject({ dismissed: true });

    // The wired speaker moves to Wi-Fi: the note is about something else now.
    listed("Living Room Sonos Arc").type = "WIRELESS";
    listed("Kitchen Sonos Era 100").type = "WIRED";
    await runReconcileOnce();
    await checkNow();
    expect(await sonosMixed()).toMatchObject({ dismissed: false });
  });

  it("keeps the Sonos note marked intended at night when a sleeping speaker wakes, and after it is marked again", async () => {
    const listed = (name: string) => client.state.clients.find((row) => row.name === name)!;
    const kitchen = listed("Kitchen Sonos Era 100");
    await runReconcileOnce();
    client.state.clients.splice(client.state.clients.indexOf(kitchen), 1);
    await runReconcileOnce();
    await checkNow();
    expect((await dismiss("sonos_mixed", true)).status).toBe(200);
    client.state.clients.push(kitchen);
    await runReconcileOnce();
    await checkNow();
    const sonosMixed = async () => (await checkup()).findings.find((finding) => finding.id === "sonos_mixed");
    expect(await sonosMixed()).toMatchObject({ dismissed: true });
    expect((await sonosMixed())?.details.devices?.map((device) => device.name)).toContain("Kitchen Sonos Era 100");

    // A new speaker: shown, and marked intended again while the kitchen one sleeps; it waking stays covered.
    client.state.clients.push({ ...kitchen, id: "44444444-4444-4444-8444-000000000998", name: "Office Sonos Roam", macAddress: "0a:00:00:00:0f:02", ipAddress: "192.0.2.198" });
    await runReconcileOnce();
    await checkNow();
    expect(await sonosMixed()).toMatchObject({ dismissed: false });
    client.state.clients.splice(client.state.clients.indexOf(kitchen), 1);
    await runReconcileOnce();
    await checkNow();
    expect((await dismiss("sonos_mixed", true)).status).toBe(200);
    client.state.clients.push(kitchen);
    await runReconcileOnce();
    await checkNow();
    expect(await sonosMixed()).toMatchObject({ dismissed: true });
  });

  it("keeps the Wi-Fi findings, and passes neither, when Wi-Fi cannot be read", async () => {
    await runReconcileOnce();
    client.listWifiBroadcasts = async () => {
      throw new Error("Wi-Fi unavailable");
    };
    const before = (await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).wifiNames;
    await checkNow();
    const state = await checkup();
    expect(checks(state)).toContain("wifi_multicast");
    expect(state.passed).not.toContain("wifi_multicast");
    expect(state.passed).not.toContain("smart_home_wifi");
    // The Wi-Fi names stay as the last read found them.
    expect(before.length).toBeGreaterThan(0);
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).wifiNames).toEqual(before);
  });

  it("keeps where the console's map puts the house, and keeps it when the console won't say", async () => {
    await runReconcileOnce();
    await checkNow();
    const stored = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    // The fixture console gives no accuracy, so the circle is the usual 200 m.
    expect(stored).toMatchObject({ consoleLatitude: 38.8977, consoleLongitude: -77.0365, consoleRadiusMeters: 200 });
    client.getSiteLocation = async () => null;
    await checkNow();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleLatitude: 38.8977, consoleRadiusMeters: 200 });
    client.getSiteLocation = async () => {
      throw new Error("Older API unavailable");
    };
    await checkNow();
    const after = await checkup();
    expect(after.error).toBeNull();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleLatitude: 38.8977, consoleRadiusMeters: 200 });
  });

  it("keeps the console's time zone, serves it beside the household's, and keeps it when the console won't say", async () => {
    await runReconcileOnce();
    await checkNow();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleTimezone: "America/New_York" });
    client.getSiteTimezone = async () => "America/Chicago";
    await checkNow();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleTimezone: "America/Chicago" });
    client.getSiteTimezone = async () => null;
    await checkNow();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleTimezone: "America/Chicago" });
    client.getSiteTimezone = async () => {
      throw new Error("Older API unavailable");
    };
    await checkNow();
    expect((await checkup()).error).toBeNull();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleTimezone: "America/Chicago" });
  });

  it("drops a console's time zone read while the connection moved to another console", async () => {
    await runReconcileOnce();
    client.getSiteTimezone = async () => {
      await prisma().household.update({ where: { id: "default" }, data: { unifiBaseUrl: "https://10.0.0.2/proxy/network/integration", consoleTimezone: null } });
      return "Europe/London";
    };
    await checkNow();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleTimezone: null });
  });

  it("drops a console's place read while the connection moved to another console", async () => {
    await runReconcileOnce();
    client.getSiteLocation = async () => {
      // The administrator switches gateways while this read is out.
      await prisma().household.update({ where: { id: "default" }, data: { unifiBaseUrl: "https://10.0.0.2/proxy/network/integration", consoleLatitude: null, consoleLongitude: null, consoleRadiusMeters: null } });
      return { latitude: 51.5, longitude: -0.12, accuracyMeters: 0 };
    };
    await checkNow();
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ consoleLatitude: null, consoleLongitude: null, consoleRadiusMeters: null });
  });

  it("keeps the house's network ranges when a network's details cannot be read", async () => {
    await runReconcileOnce();
    await checkNow();
    const before = (await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).networkSubnets;
    expect(before.length).toBeGreaterThan(0);
    client.getNetwork = async () => {
      throw new Error("Network unavailable");
    };
    await checkNow();
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).networkSubnets).toEqual(before);
  });

  it("keeps the last findings and passes nothing when the network cannot be read", async () => {
    await runReconcileOnce();
    const before = checks(await checkup());
    client.listClients = async () => {
      throw new Error("Gateway unavailable");
    };
    await checkNow();
    const state = await checkup();
    expect(state.error).toBe("Gateway unavailable");
    expect(checks(state)).toEqual(before);
    expect(state.passed).toEqual([]);
  });

  it("drops a finding once it is no longer seen", async () => {
    await runReconcileOnce();
    const iot = client.state.wifiBroadcasts.find((wifi) => wifi.name === "Home IoT")!;
    iot.multicastToUnicastConversionEnabled = false;
    await checkNow();
    const state = await checkup();
    expect(checks(state)).not.toContain("wifi_multicast");
    expect(state.passed).toContain("wifi_multicast");
  });

  it("notes a FamilyFi policy changed in UniFi after the next sync, and whether it was changed back", async () => {
    await runReconcileOnce();
    const [recorded] = await prisma().appPolicy.findMany();
    const onGateway = () => client.state.policies.find((policy) => policy.id === recorded!.unifiPolicyId)!;
    const enabled = onGateway().enabled;
    onGateway().enabled = !enabled;
    vi.spyOn(client, "updatePolicy").mockRejectedValueOnce(new Error("gateway busy"));

    // Within the checkup's interval: sync records the note on its own.
    await runReconcileOnce();
    let note = (await checkup()).findings.find((finding) => finding.check === "gateway_drift")!;
    expect(note).toMatchObject({ id: "gateway_drift:quarantine", kind: "note", message: { key: "checkup.gateway_drift", text: "Quarantine was changed in UniFi" } });
    expect(note.details.drift).toMatchObject({ rule: { id: "quarantine", name: "Quarantine" }, changes: [{ field: "switch", familyfi: enabled, gateway: !enabled }], putBack: false });
    expect(await problems()).toBe(4);

    await runReconcileOnce();
    note = (await checkup()).findings.find((finding) => finding.check === "gateway_drift")!;
    expect(note.details.drift?.putBack).toBe(true);
    expect(onGateway().enabled).toBe(enabled);
    // A full checkup keeps it too.
    await checkNow();
    expect(checks(await checkup())).toContain("gateway_drift");

    // Dismissed, it stays dismissed until UniFi changes it again.
    expect((await dismiss(note.id, true)).status).toBe(200);
    await runReconcileOnce();
    expect((await checkup()).findings.find((finding) => finding.id === note.id)?.dismissed).toBe(true);
    onGateway().name = "Renamed in UniFi";
    await runReconcileOnce();
    const again = (await checkup()).findings.find((finding) => finding.id === note.id)!;
    expect(again.dismissed).toBe(false);
    expect(again.details.drift?.changes).toEqual([{ field: "name", familyfi: expect.any(String), gateway: "Renamed in UniFi" }]);

    // FamilyFi changing the policy itself ends the note.
    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    await prisma().household.update({ where: { id: "default" }, data: { quarantineEnforced: !household.quarantineEnforced } });
    await runReconcileOnce();
    expect(checks(await checkup())).not.toContain("gateway_drift");
  });

  it("shows a newer release as a problem until it is installed, and a dismissal until the next one", async () => {
    const offering = (tag: string) => refreshUpdateCheck({ fetchImpl: async () => new Response(JSON.stringify([{ tag_name: `v${tag}` }]), { status: 200 }) });
    const failing = () => refreshUpdateCheck({ fetchImpl: async () => new Response("", { status: 503 }) });
    const [major, minor] = APP_VERSION.split(".").map(Number);
    const newer = `${major}.${minor! + 1}.0`;
    const newest = `${major}.${minor! + 2}.0`;
    try {
      await runReconcileOnce();
      const before = await problems();
      await offering(newer);
      let found = (await checkup()).findings.find((finding) => finding.check === "update_available");
      expect(found).toMatchObject({ id: "update_available", kind: "problem", details: { currentVersion: APP_VERSION, latestVersion: newer }, dismissed: false });
      expect(found!.message).toEqual({ key: "checkup.update_available", text: `FamilyFi v${newer} is ready` });
      expect(await problems()).toBe(before + 1);
      // Reads write only when the check's answer changed.
      const seen = async () => (await prisma().checkupFinding.findUniqueOrThrow({ where: { key: "update_available" } })).lastSeenAt.getTime();
      const first = await seen();
      await new Promise((resolve) => setTimeout(resolve, 5));
      await checkup();
      await problems();
      expect(await seen()).toBe(first);
      // A checkup run leaves it to the update check.
      expect((await checkNow()).status).toBe(200);
      expect(checks(await checkup())).toContain("update_available");

      expect((await dismiss("update_available", true)).status).toBe(200);
      expect(await problems()).toBe(before);
      // A check that could not answer changes nothing.
      await failing();
      expect((await checkup()).findings.find((finding) => finding.check === "update_available")?.dismissed).toBe(true);
      await offering(newest);
      found = (await checkup()).findings.find((finding) => finding.check === "update_available");
      expect(found).toMatchObject({ details: { latestVersion: newest }, dismissed: false });

      // Once FamilyFi runs another release, a row from before goes while the check has no answer.
      await failing();
      await prisma().checkupFinding.update({ where: { key: "update_available" }, data: { details: { currentVersion: "0.0.1", latestVersion: newest } } });
      expect(checks(await checkup())).not.toContain("update_available");
      expect(await problems()).toBe(before);

      await offering(newest);
      expect(checks(await checkup())).toContain("update_available");
      await offering(APP_VERSION);
      const state = await checkup();
      expect(checks(state)).not.toContain("update_available");
      expect(state.passed).toContain("update_available");
      expect(await problems()).toBe(before);
    } finally {
      await failing();
    }
  });

  it("answers 409 on Check now before UniFi is set up", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { connectionStatus: "unconfigured", unifiSiteId: null } });
    expect((await checkNow()).status).toBe(409);
  });
});

describe("Block countries", () => {
  let client: MockUnifiClient;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    client = createFixtureUnifiClient({ friendlyNames: true });
    setReconcileClientForTests(client);
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
  });

  it("is a built-in rule, off, with the recommended countries, after quarantine and Household protections", async () => {
    const list = await rules();
    expect(list.map((rule) => rule.id)).toEqual(["quarantine", "protections", "countries"]);
    const countries = list[2]!;
    expect(countries).toMatchObject({ builtIn: "countries", enabled: false, groupIds: [], countries: ["CN", "CU", "IR", "KP", "RU", "SY"] });
    expect(list[0]).not.toHaveProperty("countries");
  });

  it("covers every group when switched on, and blocks their devices by region through one policy", async () => {
    await runReconcileOnce();
    const groups = await prisma().group.findMany();
    expect(groups).toEqual([]);
    const kid = await prisma().group.create({ data: { kind: GroupKind.family, name: "Sam", familyRole: FamilyRole.child } });
    const things = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    const [phone, tv] = await prisma().device.findMany({ orderBy: { mac: "asc" }, take: 2 });
    await prisma().device.update({ where: { mac: phone!.mac }, data: { groupId: kid.id, assignment: "assigned" } });
    await prisma().device.update({ where: { mac: tv!.mac }, data: { groupId: things.id, assignment: "assigned" } });

    const on = await answered("POST /api/v1/rules/{id}/on", () => switchRule(session, "countries", true));
    expect(on.status).toBe(200);
    expect(((await on.json()) as { rule: Rule }).rule.groupIds!.sort()).toEqual([kid.id, things.id].sort());

    await runReconcileOnce();
    const policies = client.state.policies.filter((policy) => policy.destination?.trafficFilter?.type === "REGION");
    expect(policies.length).toBeGreaterThan(0);
    for (const policy of policies) {
      expect(policy.action.type).toBe("BLOCK");
      expect(policy.destination.trafficFilter).toEqual({ type: "REGION", regionFilter: { regions: ["CN", "CU", "IR", "KP", "RU", "SY"] } });
    }
    const macs = policies.flatMap((policy) => (policy.source.trafficFilter?.type === "MAC_ADDRESS" ? (policy.source.trafficFilter.macAddressFilter?.macAddresses ?? []) : []));
    expect(macs.sort()).toEqual([phone!.mac, tv!.mac].sort());

    // Its list changes in place; FamilyFi owns the policy by id.
    expect((await patchCountries({ countries: ["kp", "IR"] })).status).toBe(200);
    await runReconcileOnce();
    const after = client.state.policies.filter((policy) => policy.destination?.trafficFilter?.type === "REGION");
    expect(after.map((policy) => policy.id).sort()).toEqual(policies.map((policy) => policy.id).sort());
    expect(after[0]!.destination.trafficFilter).toEqual({ type: "REGION", regionFilter: { regions: ["IR", "KP"] } });
  });

  it("takes only its switch, groups and countries, and is never deleted", async () => {
    expect((await patchCountries({ name: "Mine" })).status).toBe(409);
    expect((await patchCountries({ countries: ["ZZ"] })).status).toBe(400);
    expect((await patchCountries({ countries: [] })).status).toBe(400);
    expect((await patchCountries({ groupIds: [] })).status).toBe(400);
    expect((await answered("DELETE /api/v1/rules/{id}", () => deleteRuleFn("countries"))).status).toBe(409);
    const quarantine = await patchRule("quarantine", { countries: ["KP"] });
    expect(quarantine.status).toBe(409);
  });

  it("takes in a new group while it covers every group, and not once it is narrowed", async () => {
    const first = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    const second = await prisma().group.create({ data: { kind: GroupKind.things, name: "Games" } });
    expect((await patchCountries({ enabled: true })).status).toBe(200);
    const add = (name: string) =>
      createGroup(name);
    const joined = ((await (await add("Printers")).json()) as { group: { id: string } }).group.id;
    expect((await rules()).find((rule) => rule.id === "countries")!.groupIds!.sort()).toEqual([first.id, second.id, joined].sort());

    expect((await patchCountries({ groupIds: [first.id] })).status).toBe(200);
    await add("Cameras");
    expect((await rules()).find((rule) => rule.id === "countries")!.groupIds).toEqual([first.id]);
  });

  it("takes in every group created at once while it covers every group", async () => {
    await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    expect((await patchCountries({ enabled: true })).status).toBe(200);
    const add = (name: string) =>
      createGroup(name);
    await Promise.all(["Printers", "Cameras", "Speakers"].map(add));
    expect((await rules()).find((rule) => rule.id === "countries")!.groupIds).toHaveLength(4);
  });

  it("switched on before there are groups, takes in the first one", async () => {
    expect((await patchCountries({ enabled: true })).status).toBe(200);
    expect((await rules()).find((rule) => rule.id === "countries")!.groupIds).toEqual([]);
    const created = await createGroup("TV");
    const id = ((await created.json()) as { group: { id: string } }).group.id;
    expect((await rules()).find((rule) => rule.id === "countries")!.groupIds).toEqual([id]);
  });

  it("stays when the groups it covers are deleted, off while other groups are left", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    const games = await prisma().group.create({ data: { kind: GroupKind.things, name: "Games" } });
    const remove = (id: string) => answered("DELETE /api/v1/groups/{id}", async () => {
        const { change } = await deleteGroupFn(id);
        return { ok: true, change };
      });
    expect((await patchCountries({ enabled: true, groupIds: [tv.id] })).status).toBe(200);
    await runReconcileOnce();
    expect((await remove(tv.id)).status).toBe(200);
    const countries = async () => (await rules()).find((rule) => rule.id === "countries");
    expect(await countries()).toMatchObject({ enabled: false, groupIds: [] });
    await runReconcileOnce();
    expect(client.state.policies.filter((policy) => policy.destination?.trafficFilter?.type === "REGION")).toEqual([]);

    // Covering the last group, it stays on, which means every group, and takes in the next one.
    expect((await patchCountries({ enabled: true, groupIds: [games.id] })).status).toBe(200);
    expect((await remove(games.id)).status).toBe(200);
    expect(await countries()).toMatchObject({ enabled: true, groupIds: [] });
  });

  it("never makes a group blocked, so an unblock leaves it alone", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    expect((await patchCountries({ enabled: true })).status).toBe(200);
    const unblock = (body: { until?: string }) =>
      answered("POST /api/v1/groups/{id}/unblock", () => unblockGroupFn(session, "unblock", tv.id, body));
    expect((await unblock({})).status).toBe(409);
    // Even given a time, Block countries is not one of the rules an unblock allows.
    await unblock({ until: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await prisma().ruleGroup.findUniqueOrThrow({ where: { ruleId_groupId: { ruleId: "countries", groupId: tv.id } } })).toMatchObject({ pauseActive: false });
  });
});
