import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentPrompt } from "@/lib/agent-prompt";
import { POST as createInvite } from "@/app/api/v1/paired/invites/route";
import { POST as claimRoute } from "@/app/api/v1/paired/invites/[id]/claim/route";
import { GET as listPaired } from "@/app/api/v1/paired/devices/route";
import { GET as session } from "@/app/api/v1/auth/session/route";
import { GET as household } from "@/app/api/v1/settings/household/route";
import { GET as health } from "@/app/api/v1/health/route";
import { GET as listGroups, POST as createGroup } from "@/app/api/v1/groups/route";
import { POST as blockGroup } from "@/app/api/v1/groups/[id]/block/route";
import { GET as getChange } from "@/app/api/v1/changes/[id]/route";
import { PUT as assignDevice } from "@/app/api/v1/devices/[mac]/assignment/route";
import { POST as mcp, GET as mcpStream } from "@/app/api/v1/mcp/route";
import { GET as authorizePage, POST as authorizeSubmit } from "@/app/api/v1/oauth/authorize/route";
import { POST as tokenRoute } from "@/app/api/v1/oauth/token/route";
import { POST as registerRoute } from "@/app/api/v1/oauth/register/route";
import { GET as resourceMetadata } from "@/app/.well-known/oauth-protected-resource/api/v1/mcp/route";
import { GET as serverMetadata } from "@/app/.well-known/oauth-authorization-server/api/v1/oauth/route";
import { MAX_BODY_BYTES } from "@/server/http";
import { FILES } from "@/i18n/tables";
import { say } from "@/i18n/message";
import { SYNC_FAILURE } from "@/lib/sync-copy";
import { prisma } from "@/server/db";
import { tunnelHeaders } from "@/server/tunnel/phone-gateway";
import { request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { pairingAdminAuth } from "../helpers/pairing";
import { TEST_ORIGIN } from "../helpers/test-env";

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** The routes the MCP address's tools call, dispatched as Next would, so each tool meets the real guards. */
const ROUTES: [string, RegExp, string[], Handler][] = [
  ["GET", /^\/api\/v1\/auth\/session$/, [], session as Handler],
  ["GET", /^\/api\/v1\/settings\/household$/, [], household as Handler],
  ["GET", /^\/api\/v1\/health$/, [], health as Handler],
  ["GET", /^\/api\/v1\/groups$/, [], listGroups as Handler],
  ["POST", /^\/api\/v1\/groups\/([^/]+)\/block$/, ["id"], blockGroup as Handler],
  ["GET", /^\/api\/v1\/changes\/([^/]+)$/, ["id"], getChange as Handler],
  ["PUT", /^\/api\/v1\/devices\/([^/]+)\/assignment$/, ["mac"], assignDevice as Handler],
];

const ownApi = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("@/server/loopback", () => ({
  async callOwnApi(path: string, init: RequestInit) {
    const url = new URL(path, "http://127.0.0.1:3000");
    const method = init.method ?? "GET";
    ownApi.calls.push(`${method} ${url.pathname} ${new Headers(init.headers).get("x-familyfi-via") ?? "home"}`);
    for (const [routeMethod, pattern, names, handler] of ROUTES) {
      const match = routeMethod === method ? pattern.exec(url.pathname) : null;
      if (!match) continue;
      const params = Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
      return handler(new Request(url, init), { params: Promise.resolve(params) });
    }
    return new Response(JSON.stringify({ error: { code: "not_found", message: `No test route for ${method} ${url.pathname}` } }), { status: 404 });
  },
}));

// Stands in for a finished translation. Set before the first German answer.
FILES.de = { ...FILES.de, errors: { ...FILES.de?.errors, gatewayKeyRejected: "DE key" } };

const PUBLIC_HOST = "home.example.net";
const REDIRECT = "https://assistant.example/oauth/callback";
const VERIFIER = "a-code-verifier-long-enough-for-pkce-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

/** A request as it reaches the app through remote access: the phone gateway's headers, on the published address. */
function remote(path: string, init: RequestInit = {}): Request {
  const incoming: Record<string, string> = { host: PUBLIC_HOST, "x-forwarded-proto": "https", ...Object.fromEntries(new Headers(init.headers).entries()) };
  return new Request(`http://${PUBLIC_HOST}${path}`, { ...init, headers: tunnelHeaders(incoming) as Record<string, string> });
}

function form(fields: Record<string, string>) {
  return { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() };
}

async function agentCode(admin: SessionAuth, scope: string): Promise<string> {
  const response = await createInvite(
    request("/api/v1/paired/invites", { method: "POST", auth: admin, headers: { "content-type": "application/json" }, body: JSON.stringify({ clientType: "agent", displayName: "Claude", scope }) }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { invite: { code: string } }).invite.code;
}

const AUTHORIZE = { response_type: "code", client_id: "familyfi-client", redirect_uri: REDIRECT, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s-1" };

/** The person pastes the prompt on the authorize page; answers the authorization code it redirects with. */
async function authorize(pairingCode: string) {
  const response = await authorizeSubmit(remote("/api/v1/oauth/authorize", form({ ...AUTHORIZE, pairing_code: agentPrompt(TEST_ORIGIN, pairingCode) })));
  return response;
}

async function exchange(code: string, overrides: Record<string, string> = {}) {
  return tokenRoute(remote("/api/v1/oauth/token", form({ grant_type: "authorization_code", code, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: "familyfi-client", ...overrides })));
}

async function signIn(admin: SessionAuth, scope = "agent:rulesOnly") {
  const redirected = await authorize(await agentCode(admin, scope));
  expect(redirected.status).toBe(303);
  const code = new URL(redirected.headers.get("location")!).searchParams.get("code")!;
  const response = await exchange(code);
  expect(response.status).toBe(200);
  return (await response.json()) as { access_token: string; refresh_token: string; expires_in: number; token_type: string };
}

async function rpc(token: string | null, message: object, headers: Record<string, string> = {}) {
  return mcp(remote("/api/v1/mcp", { method: "POST", headers: { "content-type": "application/json", ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(message) }));
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const answer = (await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, headers)).json()) as { result: { content: { text: string }[]; isError?: boolean } };
  return { isError: answer.result.isError === true, text: answer.result.content[0].text };
}

describe("FamilyFi's MCP address", () => {
  beforeEach(async () => {
    await resetDatabase();
    ownApi.calls = [];
  });
  afterEach(() => vi.unstubAllEnvs());

  it("publishes its OAuth discovery at the address remote access serves", async () => {
    const resource = (await (await resourceMetadata(remote("/.well-known/oauth-protected-resource/api/v1/mcp"))).json()) as { resource: string; authorization_servers: string[] };
    expect(resource).toMatchObject({ resource: `https://${PUBLIC_HOST}/api/v1/mcp`, authorization_servers: [`https://${PUBLIC_HOST}/api/v1/oauth`] });
    const server = (await (await serverMetadata(remote("/.well-known/oauth-authorization-server/api/v1/oauth"))).json()) as Record<string, unknown>;
    expect(server).toMatchObject({
      issuer: `https://${PUBLIC_HOST}/api/v1/oauth`,
      authorization_endpoint: `https://${PUBLIC_HOST}/api/v1/oauth/authorize`,
      token_endpoint: `https://${PUBLIC_HOST}/api/v1/oauth/token`,
      registration_endpoint: `https://${PUBLIC_HOST}/api/v1/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    });

    const unsigned = await rpc(null, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(unsigned.status).toBe(401);
    expect(unsigned.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="https://${PUBLIC_HOST}/.well-known/oauth-protected-resource/api/v1/mcp"`);
    expect((await mcpStream()).status).toBe(405);
  });

  it("registers any client with safe redirects, and keeps nothing", async () => {
    const registered = await registerRoute(remote("/api/v1/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude" }) }));
    expect(registered.status).toBe(201);
    expect(await registered.json()).toMatchObject({ client_id: expect.stringMatching(/^familyfi-/), redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    for (const uris of [["http://assistant.example/cb"], ["javascript:alert(1)"], []]) {
      const refused = await registerRoute(remote("/api/v1/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: uris }) }));
      expect(refused.status, String(uris)).toBe(400);
    }
  });

  it("reads no more of a body than it could need", async () => {
    const large = "x".repeat(MAX_BODY_BYTES);
    const registered = await registerRoute(request("/api/v1/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: large }) }));
    expect(registered.status).toBe(400);
    const token = await tokenRoute(request("/api/v1/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=refresh_token&refresh_token=${large}` }));
    expect(await token.json()).toMatchObject({ error: "unsupported_grant_type" });
  });

  it("signs an assistant in with a rules-only pairing code, as a paired agent, through remote access", async () => {
    const admin = await pairingAdminAuth();
    const page = await authorizePage(remote(`/api/v1/oauth/authorize?${new URLSearchParams(AUTHORIZE)}`));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('name="pairing_code"');
    expect(html).toContain("assistant.example");

    const redirected = await authorize(await agentCode(admin, "agent:rulesOnly"));
    expect(redirected.status).toBe(303);
    const location = new URL(redirected.headers.get("location")!);
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT);
    expect(location.searchParams.get("state")).toBe("s-1");
    expect(location.searchParams.get("iss")).toBe(`https://${PUBLIC_HOST}/api/v1/oauth`);
    const code = location.searchParams.get("code")!;

    // The verifier must match, and nothing is claimed until it does.
    expect((await exchange(code, { code_verifier: "wrong-verifier" })).status).toBe(400);
    const tokens = await exchange(code);
    expect(tokens.status).toBe(200);
    const pair = (await tokens.json()) as { access_token: string; refresh_token: string; token_type: string; expires_in: number };
    expect(pair).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    // The claim is single-use, so the code is too.
    expect(await (await exchange(code)).json()).toMatchObject({ error: "invalid_grant" });

    const { devices } = (await (await listPaired(request("/api/v1/paired/devices", { auth: admin }))).json()) as { devices: { displayName: string; clientType: string; scope: string }[] };
    expect(devices).toEqual([expect.objectContaining({ displayName: "Claude", clientType: "agent", scope: "agent:rulesOnly" })]);

    // A refresh grant is the agent's own refresh, through remote access.
    const refreshed = await tokenRoute(remote("/api/v1/oauth/token", form({ grant_type: "refresh_token", refresh_token: pair.refresh_token })));
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
    expect(next.access_token).not.toBe(pair.access_token);
    expect(next.refresh_token).not.toBe(pair.refresh_token);
  });

  it("serves the tools a rules-only agent may use, each calling the API as that agent", async () => {
    const admin = await pairingAdminAuth();
    const created = await createGroup(request("/api/v1/groups", { method: "POST", auth: admin, headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Sam", kind: "family", familyRole: "child" }) }));
    expect(created.status).toBe(201);
    const groupId = ((await created.json()) as { group: { id: string } }).group.id;
    const { access_token: token } = await signIn(admin);

    const init = (await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json()) as { result: { instructions: string; protocolVersion: string } };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.instructions).not.toMatch(/call connect/);
    expect((await rpc(token, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);

    const list = (await (await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json()) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((tool) => tool.name)).toEqual(["household", "list_groups", "get_group", "list_rules", "list_devices", "get_change", "group_action", "rule_action", "api_get"]);

    const household = await callTool(token, "household");
    expect(household.isError).toBe(false);
    expect(JSON.parse(household.text).connected).toMatchObject({ url: `https://${PUBLIC_HOST}`, scope: "agent:rulesOnly" });

    const paused = await callTool(token, "group_action", { groupId, action: "block" });
    expect(paused.isError, paused.text).toBe(false);
    expect(ownApi.calls).toContain(`POST /api/v1/groups/${groupId}/block tunnel`);

    // A tool its scope does not list still meets the API's own guard.
    const assigned = await callTool(token, "assign_device", { mac: "02:00:00:00:00:01", groupId });
    expect(assigned).toMatchObject({ isError: true, text: expect.stringMatching(/^403 agent_scope/) });
  });

  it("says why a change failed in English, whatever language the assistant's request names", async () => {
    // German is still a draft, offered outside production.
    vi.stubEnv("FAMILYFI_MODE", "test");
    const admin = await pairingAdminAuth();
    const { access_token: token } = await signIn(admin);
    const { id } = await prisma().changeResult.create({ data: { requestedRevision: 1, scope: "household", status: "failed", error: JSON.stringify(say("errors.gatewayKeyRejected")) } });
    const german = await getChange(request(`/api/v1/changes/${id}`, { auth: admin, headers: { "accept-language": "de" } }), { params: Promise.resolve({ id }) });
    expect(await german.json()).toMatchObject({ change: { error: "DE key" } });

    const answer = await callTool(token, "get_change", { changeId: id }, { "accept-language": "de" });
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.text).toContain(SYNC_FAILURE.keyRejected);
    expect(answer.text).not.toMatch(/errors\.gatewayKeyRejected|DE key/);
  });

  it("refuses a full-access code, which works on the home network only", async () => {
    const admin = await pairingAdminAuth();
    const code = await agentCode(admin, "agent:full");
    const page = await authorize(code);
    expect(page.status).toBe(400);
    expect(await page.text()).toContain("Full access works on the home network only");

    // The claim route says the same through remote access, while a rules-only code is claimed there.
    const [inviteId, token] = JSON.parse(Buffer.from(code, "base64url").toString("utf8")).code.split(".");
    const claim = (id: string, secret: string) =>
      claimRoute(remote(`/api/v1/paired/invites/${id}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: secret, deviceName: "Agent" }) }), { params: Promise.resolve({ id }) });
    const refused = await claim(inviteId, token);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "agent_remote" } });
    const [readId, readToken] = JSON.parse(Buffer.from(await agentCode(admin, "agent:readOnly"), "base64url").toString("utf8")).code.split(".");
    expect((await claim(readId, readToken)).status).toBe(200);
  });

  it("refuses a full-access agent's bearer and refresh at the MCP address through remote access", async () => {
    const admin = await pairingAdminAuth();
    const [inviteId, secret] = JSON.parse(Buffer.from(await agentCode(admin, "agent:full"), "base64url").toString("utf8")).code.split(".");
    // Claimed at home, as Connect an agent allows for full access.
    const home = await claimRoute(request(`/api/v1/paired/invites/${inviteId}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: secret, deviceName: "Agent" }) }), { params: Promise.resolve({ id: inviteId }) });
    const claimed = (await home.json()) as { token: string; refreshToken: string };
    const answer = await rpc(claimed.token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(answer.status).toBe(403);
    expect(await answer.json()).toMatchObject({ error: { code: "agent_remote" } });
    const refreshed = await tokenRoute(remote("/api/v1/oauth/token", form({ grant_type: "refresh_token", refresh_token: claimed.refreshToken })));
    expect(await refreshed.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("shows a used or wrong code on the page instead of redirecting", async () => {
    const admin = await pairingAdminAuth();
    const code = await agentCode(admin, "agent:readOnly");
    const [inviteId] = JSON.parse(Buffer.from(code, "base64url").toString("utf8")).code.split(".");
    const forged = Buffer.from(JSON.stringify({ version: 1, clientType: "agent", url: TEST_ORIGIN, code: `${inviteId}.not-the-token`, fingerprint: "f" })).toString("base64url");
    for (const pasted of [forged, "hello"]) {
      const response = await authorizeSubmit(remote("/api/v1/oauth/authorize", form({ ...AUTHORIZE, pairing_code: pasted })));
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
    }
    // Without PKCE, or with an unsafe redirect, nothing is sent anywhere.
    for (const params of [{ ...AUTHORIZE, code_challenge_method: "plain" }, { ...AUTHORIZE, redirect_uri: "http://assistant.example/cb" }]) {
      const response = await authorizePage(remote(`/api/v1/oauth/authorize?${new URLSearchParams(params)}`));
      expect(response.status).toBe(400);
    }
  });
});
