import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { POST as testConnection } from "@/app/api/v1/settings/unifi/test/route";
import { prisma } from "@/server/db";
import { saveUnifiConnection } from "@/server/unifi-settings";
import {
  getSharedDevMockClient,
  DEV_MOCK_API_KEY,
  DEV_MOCK_BASE_URL,
  DEV_MOCK_SITE_ID,
  resetDevMockClientForTests,
} from "@/server/unifi/dev-mock";
import { tryUnifiConnection, UnifiTestBody } from "@/server/unifi-settings";
import { MIN_UNIFI_NETWORK_VERSION, UNIFI_TEST_HELP } from "@/server/unifi/explain";
import { UnifiHttpError } from "@/server/unifi/errors";
import { answered } from "../helpers/answered";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";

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

function probeRoute(auth: SessionAuth | undefined, body: unknown) {
  return testConnection(
    request("/api/v1/settings/unifi/test", {
      method: "POST",
      auth,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

/** Tests a connection. No caller, or a body the request schema refuses, goes through the route, whose refusal that is. */
function probe(auth: SessionAuth | undefined, body: unknown) {
  const parsed = UnifiTestBody.safeParse(body);
  if (!auth || !parsed.success) return probeRoute(auth, body);
  return answered("POST /api/v1/settings/unifi/test", async () => ({ ok: true, ...(await tryUnifiConnection(parsed.data)) }));
}

describe("POST /api/v1/settings/unifi/test", () => {
  const previous = process.env.FAMILYFI_MODE;
  let auth: SessionAuth;

  beforeEach(async () => {
    process.env.FAMILYFI_MODE = "dev";
    resetDevMockClientForTests();
    await resetDatabase();
    auth = await signedIn();
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previous;
    resetDevMockClientForTests();
  });

  it("needs a session and the CSRF header", async () => {
    expect((await probe(undefined, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL })).status).toBe(401);
    const withoutCsrf = await testConnection(
      request("/api/v1/settings/unifi/test", {
        method: "POST",
        headers: { cookie: auth.cookie, "content-type": "application/json" },
        body: JSON.stringify({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL }),
      }),
    );
    expect(withoutCsrf.status).toBe(403);
  });

  it("probes a new key and target without saving either", async () => {
    // Through the route: its 200 and the `ok` beside the result are the route's own.
    const response = await probeRoute(auth, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: false });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; site: { id: string }; networks: unknown[] };
    expect(body.ok).toBe(true);
    expect(body.site.id).toBe(DEV_MOCK_SITE_ID);
    expect(body.networks.length).toBeGreaterThan(0);

    const household = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(household.unifiKeyLastFour).toBeNull();
    expect(household.unifiKeyCiphertext).toBeNull();
    expect(household.unifiSiteId).toBeNull();
  });

  it("tests the saved connection when no key is sent, and says so when none is saved", async () => {
    const unsaved = await probe(auth, {});
    expect(unsaved.status).toBe(400);
    expect(((await unsaved.json()) as { error: { code: string } }).error.code).toBe("unifi_invalid");

    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    const named = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(named.unifiSiteName).toBeTruthy();
    await prisma().household.update({ where: { id: "default" }, data: { unifiSiteName: null } });
    const saved = await probe(auth, {});
    expect(saved.status).toBe(200);
    // A test of the saved connection learns the site's name for Settings.
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).unifiSiteName).toBe(named.unifiSiteName);
    expect(((await saved.json()) as { site: { id: string } }).site.id).toBe(DEV_MOCK_SITE_ID);
  });

  it("refuses a key without exactly one target", async () => {
    const neither = await probe(auth, { apiKey: DEV_MOCK_API_KEY });
    expect(neither.status).toBe(400);
    expect(((await neither.json()) as { error: { code: string } }).error.code).toBe("invalid_request");
    const both = await probe(auth, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL, consoleId: "console" });
    expect(both.status).toBe(400);
  });

  it("reports a console it cannot reach as a failed probe in plain words, with the guide's help", async () => {
    delete process.env.FAMILYFI_MODE;
    const response = await probe(auth, { apiKey: "not-a-real-key", baseUrl: "https://127.0.0.1:65530/proxy/network/integration" });
    expect(response.status).toBe(400);
    const { error } = (await response.json()) as { error: { code: string; message: string; link?: unknown; sites?: unknown } };
    expect(error.code).toBe("unifi_invalid");
    expect(error.message).toMatch(/^FamilyFi can’t reach a gateway at 127\.0\.0\.1:65530\./);
    expect(error.link).toEqual({ ...UNIFI_TEST_HELP, label: "Help with connecting your gateway" });
    expect(error.sites).toBeUndefined();
  });

  it("offers a console's sites by name when it has several and none is chosen, and tests the one chosen", async () => {
    const mock = getSharedDevMockClient();
    const cabin = { id: "44444444-4444-4444-8444-444444444444", internalReference: "cabin", name: "Cabin" };
    mock.state.sites.push(cabin);
    const home = mock.state.sites.find((site) => site.id === DEV_MOCK_SITE_ID)!;

    const unchosen = await probe(auth, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    expect(unchosen.status).toBe(400);
    const { error } = (await unchosen.json()) as { error: { code: string; message: string; sites?: unknown; link?: unknown } };
    expect(error.code).toBe("unifi_invalid");
    expect(error.message).toBe("Your gateway has more than one site. Choose the site your home uses.");
    expect(error.sites).toEqual([{ id: home.id, name: home.name }, { id: cabin.id, name: cabin.name }]);
    expect(error.link).toBeUndefined();

    const gone = await probe(auth, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL, siteId: "not-a-site" });
    expect(((await gone.json()) as { error: { message: string; sites?: unknown[] } }).error.sites).toHaveLength(2);

    const chosen = await probe(auth, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL, siteId: DEV_MOCK_SITE_ID });
    expect(chosen.status).toBe(200);
    const body = (await chosen.json()) as { site: { id: string }; siteCount: number; sites?: unknown };
    expect(body.siteCount).toBe(2);
    expect(body.sites).toEqual([{ id: home.id, name: home.name }, { id: cabin.id, name: cabin.name }]);
  });

  it("reads the firewall policies, and explains their failure on an older UniFi Network as an update", async () => {
    const mock = getSharedDevMockClient();
    mock.state.version = "10.0.162";
    mock.listPolicies = async (siteId: string) => {
      throw new UnifiHttpError(404, "GET", `/v1/sites/${siteId}/firewall/policies`, "");
    };
    const response = await probe(auth, { apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    expect(response.status).toBe(400);
    const { error } = (await response.json()) as { error: { code: string; message: string } };
    expect(error.code).toBe("unifi_invalid");
    expect(error.message).toBe(
      `Your gateway runs UniFi Network 10.0.162. FamilyFi needs UniFi Network ${MIN_UNIFI_NETWORK_VERSION} or later. Update UniFi Network, then test again.`,
    );
  });
});
