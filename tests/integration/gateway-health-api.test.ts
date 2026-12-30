/**
 * FamilyFi's load on the console. `GET /health?gateway=true` answers FamilyFi's own count, and only
 * for a session; `/health` never asks the console, with it or without; the routes every open page polls must not ask it at all once a
 * reconcile pass has read what they show.
 */
import { SessionKind } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as getHealth } from "@/app/api/v1/health/route";
import { createSession } from "@/server/auth";
import { prisma } from "@/server/db";
import { runReconcileOnce } from "@/server/reconciliation";
import { getHouseholdSettings } from "@/server/household";
import { getUnifiSettings, saveManagedNetworks, saveUnifiConnection } from "@/server/unifi-settings";
import { DEV_MOCK_API_KEY, DEV_MOCK_BASE_URL, getSharedDevMockClient, resetDevMockClientForTests } from "@/server/unifi/dev-mock";
import { forgetSiteNetworks } from "@/server/unifi/network-cache";
import type { GatewayHealth, UnifiSettings } from "@/lib/types";
import { recordUnifiRequest, resetUnifiRequestMeterForTests } from "@/server/unifi/request-meter";
import { resetDatabase } from "../helpers/db";
import { pairingAdmin } from "../helpers/pairing";
import { answered } from "../helpers/answered";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";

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

const getUnifi = () => answered("GET /api/v1/settings/unifi", async () => ({ unifi: await getUnifiSettings() }));
const getHousehold = () => answered("GET /api/v1/settings/household", async () => ({ household: await getHouseholdSettings() }));

describe("gateway health and the console's polled load", () => {
  const previous = process.env.FAMILYFI_MODE;
  let auth: SessionAuth;

  beforeEach(async () => {
    process.env.FAMILYFI_MODE = "dev";
    resetDevMockClientForTests();
    resetUnifiRequestMeterForTests();
    await resetDatabase();
    auth = await signedIn();
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previous;
    resetDevMockClientForTests();
  });

  it("keeps the plain readiness check public, and never asks the console for it", async () => {
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    const client = getSharedDevMockClient();
    const before = client.calls.length;
    const response = await getHealth(request("/api/v1/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("gateway");
    expect(client.calls.slice(before)).toEqual([]);
  });

  it("gives FamilyFi's requests to the gateway only to a session, and to no Watch or agent", async () => {
    expect((await getHealth(request("/api/v1/health?gateway=true"))).status).toBe(401);
    // No device acts as the recovery admin, so these act as a personal administrator.
    const account = await pairingAdmin();
    for (const [client, scope] of [
      ["app-watch", "app:rulesOnly"],
      ["agent", "agent:full"],
      ["agent", "agent:readOnly"],
    ] as const) {
      const device = await prisma().pairedDevice.create({ data: { displayName: `${client} ${scope}`, clientType: client, scope, accountId: client === "agent" ? account.id : null } });
      const issued = await createSession({ accountId: account.id, username: account.username, kind: SessionKind.bearer, deviceId: device.id });
      const response = await getHealth(request("/api/v1/health?gateway=true", { auth: { cookie: "", csrf: "", token: issued.raw } }));
      expect(response.status, `${client} ${scope}`).toBe(403);
    }
  });

  it("answers FamilyFi's own count of its requests, asking the console nothing", async () => {
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    recordUnifiRequest("GET", "/v1/info", 12, true);
    recordUnifiRequest("GET", "/v1/info", 20, false);
    const client = getSharedDevMockClient();
    const before = client.calls.length;
    const response = await getHealth(request("/api/v1/health?gateway=true", { auth }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; gateway: GatewayHealth };
    expect(body.status).toBe("ok");
    expect(body.gateway).toEqual({ requests: { windowSec: 300, total: 2, errors: 1, endpoints: [{ endpoint: "GET /v1/info", count: 2, averageMs: 16 }] } });
    expect(client.calls.slice(before)).toEqual([]);
  });

  it("serves the polled settings without asking the console after a reconcile pass", async () => {
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    const client = getSharedDevMockClient();
    const beforePass = client.calls.length;
    await runReconcileOnce();
    // A pass has no use for the console's version.
    expect(client.calls.slice(beforePass).some((call) => call.path === "/v1/info")).toBe(false);

    const before = client.calls.length;
    const unifi = await getUnifi();
    const household = await getHousehold();
    expect(unifi.status).toBe(200);
    expect(household.status).toBe(200);
    expect(((await unifi.json()) as { unifi: UnifiSettings }).unifi.networks.length).toBeGreaterThan(0);
    expect(client.calls.slice(before)).toEqual([]);
  });

  it("reads the networks from the console itself when no recent pass has", async () => {
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    forgetSiteNetworks();
    const client = getSharedDevMockClient();
    const before = client.calls.length;
    const first = await getUnifi();
    expect(((await first.json()) as { unifi: UnifiSettings }).unifi.networks.length).toBeGreaterThan(0);
    const asked = client.calls.length - before;
    expect(asked).toBeGreaterThan(0);
    // The answer is kept for the next page refresh.
    await getUnifi();
    expect(client.calls.length - before).toBe(asked);
  });

  it("checks a network choice against the console itself, not the last pass's list", async () => {
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    await runReconcileOnce();
    const client = getSharedDevMockClient();
    const before = client.calls.length;
    await saveManagedNetworks({ manageAllNetworks: true });
    expect(client.calls.slice(before).some((call) => call.path.endsWith("/networks"))).toBe(true);
  });
});
