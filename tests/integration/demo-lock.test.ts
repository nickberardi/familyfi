import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { POST as removeLeftovers } from "@/app/api/v1/checkup/leftover-policies/remove/route";
import { POST as createAccount } from "@/app/api/v1/accounts/route";
import { DELETE as deleteAccount, PUT as updateAccount } from "@/app/api/v1/accounts/[id]/route";
import { PUT as setPassword } from "@/app/api/v1/accounts/[id]/password/route";
import { POST as createEndpoint } from "@/app/api/v1/connection/endpoints/route";
import { DELETE as deleteEndpoint, PUT as updateEndpoint } from "@/app/api/v1/connection/endpoints/[id]/route";
import { POST as checkEndpoint } from "@/app/api/v1/connection/endpoints/[id]/check/route";
import { POST as computePin } from "@/app/api/v1/connection/pins/route";
import { PUT as setHome } from "@/app/api/v1/connection/home/route";
import { PUT as setAssistant } from "@/app/api/v1/connection/assistant/route";
import { GET as tunnelState, PUT as setTunnel } from "@/app/api/v1/connection/tunnel/route";
import { POST as createGroup } from "@/app/api/v1/groups/route";
import { DELETE as clearGroupResolver, PUT as setGroupResolver } from "@/app/api/v1/groups/[id]/resolver/route";
import { POST as pauseGroupRule } from "@/app/api/v1/groups/[id]/rules/[ruleId]/pause/route";
import { POST as unblockGroup } from "@/app/api/v1/groups/[id]/unblock/route";
import { POST as endUnblock } from "@/app/api/v1/groups/[id]/unblock/end/route";
import { POST as extendUnblock } from "@/app/api/v1/groups/[id]/unblock/extend/route";
import { POST as createInvite } from "@/app/api/v1/paired/invites/route";
import { PATCH as patchRule } from "@/app/api/v1/rules/[id]/route";
import { POST as turnOffRule } from "@/app/api/v1/rules/[id]/off/route";
import { POST as turnOnRule } from "@/app/api/v1/rules/[id]/on/route";
import { POST as pauseRule } from "@/app/api/v1/rules/[id]/pause/route";
import { PUT as setHousehold } from "@/app/api/v1/settings/household/route";
import { DELETE as removePush, PUT as registerPush } from "@/app/api/v1/paired/devices/[id]/push/route";
import { PUT as setAlerts } from "@/app/api/v1/paired/devices/[id]/alerts/route";
import { GET as exportHousehold } from "@/app/api/v1/settings/export/route";
import { POST as importHousehold } from "@/app/api/v1/settings/import/route";
import { PUT as setUnifi } from "@/app/api/v1/settings/unifi/route";
import { PUT as setProvider } from "@/app/api/v1/settings/providers/[capability]/route";
import { POST as installUpdate } from "@/app/api/v1/settings/update/install/route";
import { PUT as setUpdateSchedule } from "@/app/api/v1/settings/update/schedule/route";
import { DELETE as clearResolver, PUT as setResolver } from "@/app/api/v1/upstream/resolver/route";
import { prisma } from "@/server/db";
import { DEMO_SET_UP_LINK } from "@/lib/demo";
import { ensureDemoRoute } from "@/server/demo";
import { DEV_MOCK_ROGUE_POLICY_ID } from "@/server/unifi/dev-mock";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { pairingAdmin } from "../helpers/pairing";

/**
 * In demo mode every visitor shares one household, so its configuration is locked: the gateway,
 * household settings, accounts, resolvers, how phones connect, installing updates, and exporting or
 * importing the household. The household itself (groups,
 * rules, pauses, devices) and pairing a phone work as they do at home.
 */
const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const DEMO_URL = "https://demo.familyfi.test";
const saved = { mode: process.env.FAMILYFI_MODE, url: process.env.FAMILYFI_DEMO_URL };

async function adminAuth(): Promise<SessionAuth> {
  return authFromLogin(
    await login(request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }) })),
  );
}

function write(auth: SessionAuth, path: string, method: string, body: unknown = {}) {
  return request(path, { method, auth, headers: { "content-type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify(body) });
}

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });

describe("demo mode", () => {
  beforeEach(async () => {
    await resetDatabase();
    process.env.FAMILYFI_MODE = "demo";
    process.env.FAMILYFI_DEMO_URL = DEMO_URL;
    await ensureDemoRoute();
  });

  afterEach(() => {
    for (const [key, value] of [["FAMILYFI_MODE", saved.mode], ["FAMILYFI_DEMO_URL", saved.url]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("locks every configuration write", async () => {
    const auth = await adminAuth();
    const admin = await prisma().account.findUniqueOrThrow({ where: { username: "admin" } });
    const route = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { url: DEMO_URL } });
    const group = (await prisma().group.create({ data: { name: "Kids", kind: "family" } })).id;
    const before = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });

    const responses = [
      await setHousehold(write(auth, "/api/v1/settings/household", "PUT", { timezone: "Europe/London" })),
      await setHousehold(write(auth, "/api/v1/settings/household", "PUT", { alertsRelay: true })),
      // Phone alerts never leave the shared demo.
      await registerPush(write(auth, "/api/v1/paired/devices/phone/push", "PUT", {}), params({ id: "phone" })),
      await removePush(write(auth, "/api/v1/paired/devices/phone/push", "DELETE"), params({ id: "phone" })),
      await setAlerts(write(auth, "/api/v1/paired/devices/phone/alerts", "PUT", { kinds: {} }), params({ id: "phone" })),
      await setUnifi(write(auth, "/api/v1/settings/unifi", "PUT", { baseUrl: "https://192.0.2.1/proxy/network/integration", apiKey: "a-real-looking-key" })),
      await setProvider(write(auth, "/api/v1/settings/providers/content_filtering", "PUT", { providerId: "familyfi.unifi", values: {} }), params({ capability: "content_filtering" })),
      await createAccount(write(auth, "/api/v1/accounts", "POST", { username: "visitor", displayName: "Visitor", password: "visitor-password", isAdmin: true })),
      await updateAccount(write(auth, `/api/v1/accounts/${admin.id}`, "PUT", { displayName: "Mine now" }), params({ id: admin.id })),
      await deleteAccount(write(auth, `/api/v1/accounts/${admin.id}`, "DELETE"), params({ id: admin.id })),
      await setPassword(write(auth, `/api/v1/accounts/${admin.id}/password`, "PUT", { password: "locked-out-everyone" }), params({ id: admin.id })),
      await setResolver(write(auth, "/api/v1/upstream/resolver", "PUT", { url: "https://dns.example.com/dns-query" })),
      await clearResolver(write(auth, "/api/v1/upstream/resolver", "DELETE")),
      await setGroupResolver(write(auth, `/api/v1/groups/${group}/resolver`, "PUT", { url: "https://dns.example.com/dns-query" }), params({ id: group })),
      await clearGroupResolver(write(auth, `/api/v1/groups/${group}/resolver`, "DELETE"), params({ id: group })),
      await createEndpoint(write(auth, "/api/v1/connection/endpoints", "POST", { url: "https://elsewhere.example.com", transport: "lan", trustMode: "system" })),
      await updateEndpoint(write(auth, `/api/v1/connection/endpoints/${route.id}`, "PUT", { url: "https://elsewhere.example.com" }), params({ id: route.id })),
      await deleteEndpoint(write(auth, `/api/v1/connection/endpoints/${route.id}`, "DELETE"), params({ id: route.id })),
      await checkEndpoint(write(auth, `/api/v1/connection/endpoints/${route.id}/check`, "POST"), params({ id: route.id })),
      await computePin(write(auth, "/api/v1/connection/pins", "POST", { url: "https://192.0.2.10:8443" })),
      await setTunnel(write(auth, "/api/v1/connection/tunnel", "PUT", { mode: "quick" })),
      await setHome(write(auth, "/api/v1/connection/home", "PUT", { url: "http://192.168.1.10:7001" })),
      await setAssistant(write(auth, "/api/v1/connection/assistant", "PUT", { mode: "off" })),
      await setUpdateSchedule(write(auth, "/api/v1/settings/update/schedule", "PUT", { enabled: false, days: [], time: "00:00" })),
      await installUpdate(write(auth, "/api/v1/settings/update/install", "POST")),
      await exportHousehold(request("/api/v1/settings/export", { auth })),
      await importHousehold(write(auth, "/api/v1/settings/import?mode=apply", "POST")),
      await removeLeftovers(write(auth, "/api/v1/checkup/leftover-policies/remove", "POST", { policyIds: [DEV_MOCK_ROGUE_POLICY_ID] })),
      // The built-in quarantine rule's switch is the household's quarantine setting.
      await turnOnRule(write(auth, "/api/v1/rules/quarantine/on", "POST"), params({ id: "quarantine" })),
      await turnOffRule(write(auth, "/api/v1/rules/quarantine/off", "POST"), params({ id: "quarantine" })),
      await patchRule(write(auth, "/api/v1/rules/quarantine", "PATCH", { enabled: true }), params({ id: "quarantine" })),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: { code: string; link?: unknown } }).error).toMatchObject({ code: "demo_locked", link: DEMO_SET_UP_LINK });
    }

    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toEqual(before);
    expect(await prisma().account.count()).toBe(1);
    expect(await prisma().connectionEndpoint.findMany()).toEqual([route]);
  });

  it("still runs the household and pairs a phone through the demo's address", async () => {
    const auth = await adminAuth();
    const created = await createGroup(write(auth, "/api/v1/groups", "POST", { name: "Kids", kind: "family", familyRole: "child" }));
    expect(created.status).toBe(201);
    const { group } = (await created.json()) as { group: { id: string } };
    const paused = await pauseGroupRule(write(auth, `/api/v1/groups/${group.id}/rules/internet/pause`, "POST"), params({ id: group.id, ruleId: "internet" }));
    expect(paused.status).toBe(200);
    // Unblock and its end and extend are household controls, not configuration.
    expect((await unblockGroup(write(auth, `/api/v1/groups/${group.id}/unblock`, "POST"), params({ id: group.id }))).status).toBe(200);
    const extended = await extendUnblock(write(auth, `/api/v1/groups/${group.id}/unblock/extend`, "POST", { minutes: 15 }), params({ id: group.id }));
    expect(((await extended.json()) as { error: { code: string } }).error.code).toBe("not_unblocked");
    expect((await endUnblock(write(auth, `/api/v1/groups/${group.id}/unblock/end`, "POST"), params({ id: group.id }))).status).toBe(200);
    // Quarantine is paused like any rule; only its switch is configuration.
    await prisma().household.update({ where: { id: "default" }, data: { quarantineEnforced: true } });
    expect((await pauseRule(write(auth, "/api/v1/rules/quarantine/pause", "POST"), params({ id: "quarantine" }))).status).toBe(200);

    const route = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { url: DEMO_URL } });
    expect(route).toMatchObject({ kind: "own", transport: "lan", trustMode: "system", edgeAuth: "none" });
    // Every visitor is using that address, and nothing in the demo can record or check it, so it
    // reads as on rather than as a route nothing has come in through.
    const tunnel = ((await (await tunnelState(request("/api/v1/connection/tunnel", { auth }))).json()) as { tunnel: { status: string; reachability: unknown } }).tunnel;
    expect(tunnel).toMatchObject({ status: "running", reachability: null });
    // A phone pairs as a personal administrator, never the recovery admin.
    const accountId = (await pairingAdmin()).id;
    const invite = await createInvite(write(auth, "/api/v1/paired/invites", "POST", { clientType: "app", endpointId: route.id, accountId, displayName: "Reviewer iPhone" }));
    expect(invite.status).toBe(201);
  });
});
