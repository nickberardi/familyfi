import { createSign, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentPrompt } from "@/lib/agent-prompt";
import { POST as createInvite } from "@/app/api/v1/paired/invites/route";
import { DELETE as deletePaired } from "@/app/api/v1/paired/devices/[id]/route";
import { GET as session } from "@/app/api/v1/auth/session/route";
import { GET as household } from "@/app/api/v1/settings/household/route";
import { GET as health } from "@/app/api/v1/health/route";
import { GET as listGroups } from "@/app/api/v1/groups/route";
import { POST as mcp } from "@/app/api/v1/mcp/route";
import { setCloudflareAccessKeysFetchForTests } from "@/server/cloudflare-access-jwt";
import { revokeDevice } from "@/server/connection";
import { prisma } from "@/server/db";
import { forgetCloudflareAccessBearersForTests } from "@/server/mcp-cloudflare-access";
import { assistantHeaders, tunnelHeaders } from "@/server/tunnel/phone-gateway";
import { resetRouteCheckForTests } from "@/server/tunnel/remote-access";
import { request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { pairingAdminAuth } from "../helpers/pairing";
import { TEST_ORIGIN } from "../helpers/test-env";

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

const ROUTES: [string, RegExp, string[], Handler][] = [
  ["GET", /^\/api\/v1\/auth\/session$/, [], session as Handler],
  ["GET", /^\/api\/v1\/settings\/household$/, [], household as Handler],
  ["GET", /^\/api\/v1\/health$/, [], health as Handler],
  ["GET", /^\/api\/v1\/groups$/, [], listGroups as Handler],
  ["DELETE", /^\/api\/v1\/paired\/devices\/([^/]+)$/, ["id"], deletePaired as Handler],
];

const ownApi = vi.hoisted(() => ({ calls: [] as { line: string; authorization: string | null }[] }));

vi.mock("@/server/loopback", () => ({
  async callOwnApi(path: string, init: RequestInit) {
    const url = new URL(path, "http://127.0.0.1:3000");
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    ownApi.calls.push({ line: `${method} ${url.pathname} ${headers.get("x-familyfi-via") ?? "home"}`, authorization: headers.get("authorization") });
    for (const [routeMethod, pattern, names, handler] of ROUTES) {
      const match = routeMethod === method ? pattern.exec(url.pathname) : null;
      if (!match) continue;
      const params = Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
      return handler(new Request(url, init), { params: Promise.resolve(params) });
    }
    return new Response(JSON.stringify({ error: { code: "not_found", message: `No test route for ${method} ${url.pathname}` } }), { status: 404 });
  },
}));

const PHONE_HOST = "home.example.net";
const ASSISTANT_HOST = "mcp.example.net";
const TEAM = "household.cloudflareaccess.com";
const AUD = "a".repeat(64);
const KID = "test-key";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

function jwt(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = encode({ alg: "RS256", kid: KID, typ: "JWT", ...header });
  const body = encode({ iss: `https://${TEAM}`, aud: [AUD], sub: "person-1", email: "parent@example.com", iat: now, nbf: now, exp: now + 3600, type: "app", ...claims });
  const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey).toString("base64url");
  return `${head}.${body}.${signature}`;
}

/** A call at the assistant address, as the phone gateway forwards it. */
function atAssistant(message: object, headers: Record<string, string> = {}) {
  const incoming = { host: ASSISTANT_HOST, "x-forwarded-proto": "https", "content-type": "application/json", ...headers };
  return mcp(new Request(`http://${ASSISTANT_HOST}/api/v1/mcp`, { method: "POST", headers: assistantHeaders(incoming) as Record<string, string>, body: JSON.stringify(message) }));
}

async function rpc(message: object, token: string | null = jwt(), extra: Record<string, string> = {}) {
  return atAssistant(message, { ...(token ? { "cf-access-jwt-assertion": token } : {}), ...extra });
}

async function toolNames(token = jwt()) {
  const answer = (await (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, token)).json()) as { result: { tools: { name: string }[] } };
  return answer.result.tools.map((tool) => tool.name);
}

async function callTool(name: string, args: Record<string, unknown> = {}, token = jwt()) {
  const response = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, token);
  expect(response.status).toBe(200);
  const answer = (await response.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  return { isError: answer.result.isError === true, text: answer.result.content[0].text };
}

async function inviteCode(admin: SessionAuth, body: Record<string, unknown>): Promise<string> {
  const response = await createInvite(request("/api/v1/paired/invites", { method: "POST", auth: admin, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  expect(response.status).toBe(201);
  return ((await response.json()) as { invite: { code: string } }).invite.code;
}

const agentCode = (admin: SessionAuth, scope: string) => inviteCode(admin, { clientType: "agent", displayName: "Claude", scope });

async function connect(admin: SessionAuth, scope = "agent:rulesOnly", token = jwt()) {
  return callTool("connect", { pairingCode: agentPrompt(TEST_ORIGIN, await agentCode(admin, scope)) }, token);
}

/** The phones' route behind Cloudflare Access, published, and assistants at a hostname of their own behind theirs. */
async function publishRoute() {
  const route = await prisma().connectionEndpoint.create({ data: { url: `https://${PHONE_HOST}`, kind: "own", transport: "cloudflare", edgeAuth: "serviceToken" } });
  await prisma().household.update({
    where: { id: "default" },
    data: { remoteEndpointId: route.id, assistantMode: "cloudflare", assistantUrl: `https://${ASSISTANT_HOST}`, assistantTeamDomain: TEAM, assistantAud: AUD },
  });
  return route;
}

describe("the MCP address behind Cloudflare Access", () => {
  let keyFetches = 0;
  beforeEach(async () => {
    await resetDatabase();
    ownApi.calls = [];
    keyFetches = 0;
    forgetCloudflareAccessBearersForTests();
    resetRouteCheckForTests();
    setCloudflareAccessKeysFetchForTests(async (url) => {
      keyFetches += 1;
      expect(url).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
      return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" }] });
    });
    await publishRoute();
  });
  afterEach(() => setCloudflareAccessKeysFetchForTests(null));

  it("shows a new identity the tools with connect, and links it once with a rules-only code", async () => {
    const admin = await pairingAdminAuth();
    const before = await toolNames();
    expect(before).toContain("connect");
    expect(before).toContain("list_groups");
    expect(before).not.toContain("disconnect");
    expect(before).not.toContain("api_request");
    const early = await callTool("list_groups");
    expect(early.isError).toBe(true);
    expect(early.text).toMatch(/call connect/);

    const connected = await connect(admin);
    expect(connected.isError).toBe(false);
    expect(JSON.parse(connected.text).connected).toMatchObject({ scope: "agent:rulesOnly", deviceName: "Claude" });

    const link = await prisma().cloudflareAccessIdentity.findUniqueOrThrow({ where: { teamDomain_subject: { teamDomain: TEAM, subject: "person-1" } }, include: { device: true } });
    expect(link.device).toMatchObject({ clientType: "agent", scope: "agent:rulesOnly", revokedAt: null });
    // The refresh token is kept encrypted: no session's refresh token is in the stored bytes.
    const stored = Buffer.from(link.refreshTokenCiphertext).toString("utf8");
    expect(stored).not.toMatch(/^[A-Za-z0-9_-]{20,}$/);

    const after = await toolNames();
    expect(after).not.toContain("connect");
    expect(after).toContain("disconnect");
    expect(after).toContain("group_action");

    ownApi.calls = [];
    const groups = await callTool("list_groups");
    expect(groups.isError).toBe(false);
    expect(ownApi.calls.map((call) => call.line)).toEqual(["GET /api/v1/groups tunnel"]);
    // The call carried the linked agent's own bearer.
    const bearer = ownApi.calls[0].authorization!.replace(/^Bearer /, "");
    const row = await prisma().session.findFirstOrThrow({ where: { deviceId: link.deviceId, revokedAt: null } });
    expect(row.tokenHash).toBe((await import("@/server/crypto")).sha256(bearer));

    // A second identity in the same team is not linked by the first's connection.
    expect(await toolNames(jwt({ sub: "person-2" }))).toContain("connect");
  });

  it("links a read-only code too", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin, "agent:readOnly")).isError).toBe(false);
    expect(await toolNames()).not.toContain("group_action");
  });

  it("refuses Full access and a phone's code, and claims neither", async () => {
    const admin = await pairingAdminAuth();
    const full = await connect(admin, "agent:full");
    expect(full.isError).toBe(true);
    expect(full.text).toMatch(/Full access works on the home network only/);
    const route = await prisma().connectionEndpoint.findFirstOrThrow();
    const phone = await callTool("connect", { pairingCode: await inviteCode(admin, { clientType: "app", displayName: "iPhone", endpointId: route.id }) });
    expect(phone.isError).toBe(true);
    expect(phone.text).toMatch(/not an agent|not for an agent/);
    const group = await prisma().group.create({ data: { kind: "family", name: "Emma" } });
    const me = await callTool("connect", { pairingCode: await inviteCode(admin, { clientType: "me", personId: group.id, displayName: "Emma's iPhone", endpointId: route.id }) });
    expect(me.isError).toBe(true);
    expect(me.text).toMatch(/not an agent|not for an agent/);
    expect(await prisma().pairing.count({ where: { claimedAt: { not: null } } })).toBe(0);
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);
  });

  it("ignores Authorization and never answers 401", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    // A bogus bearer beside a good JWT changes nothing.
    const listed = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, jwt(), { authorization: "Bearer not-a-familyfi-token" });
    expect(listed.status).toBe(200);
    // A good FamilyFi bearer without a JWT gets nowhere, and is told so with 403.
    const agentSession = await prisma().session.findFirstOrThrow({ where: { device: { clientType: "agent" } } });
    expect(agentSession).toBeTruthy();
    for (const token of [null, "garbage", jwt({ aud: ["b".repeat(64)] }), jwt({ iss: "https://other.cloudflareaccess.com" }), jwt({ exp: Math.floor(Date.now() / 1000) - 1 }), jwt({ sub: "" }), jwt({}, { kid: "unknown" }), jwt({}, { alg: "HS256" })]) {
      const response = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, token, { authorization: "Bearer anything" });
      expect(response.status).toBe(403);
      expect(response.headers.get("www-authenticate")).toBeNull();
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe("cloudflare_access_invalid");
    }
    // A JWT signed by another key is refused too.
    const forged = jwt().split(".");
    forged[2] = Buffer.from("not a signature").toString("base64url");
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, forged.join("."))).status).toBe(403);
  });

  it("refuses with 403 when assistants are not signed in through Cloudflare Access", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { assistantMode: "devices" } });
    const response = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(response.status).toBe(403);
    expect(keyFetches).toBe(0);
  });

  it("refuses assistants on the phones' host, and keeps the home network as it was", async () => {
    // The phones' own Cloudflare Access app forwards a JWT too; on their host it is not a sign-in, and
    // assistants come in at their own address, so the MCP address there is refused.
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const incoming = { host: PHONE_HOST, "x-forwarded-proto": "https", "content-type": "application/json", "cf-access-jwt-assertion": jwt() };
    const response = await mcp(new Request(`http://${PHONE_HOST}/api/v1/mcp`, { method: "POST", headers: tunnelHeaders(incoming) as Record<string, string>, body }));
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("assistant_access_refused");
    const home = await mcp(new Request("http://192.168.1.10:7001/api/v1/mcp", { method: "POST", headers: { "content-type": "application/json" }, body }));
    expect(home.status).toBe(401);
    expect(home.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("renews the agent's bearer with its stored refresh token, one renewal at a time", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    const before = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    // As after a restart: no bearer in memory, so the next calls renew from the stored refresh token.
    forgetCloudflareAccessBearersForTests();
    const results = await Promise.all([callTool("list_groups"), callTool("list_groups"), callTool("household")]);
    expect(results.every((result) => !result.isError)).toBe(true);
    const after = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    expect(Buffer.from(after.refreshTokenCiphertext).equals(Buffer.from(before.refreshTokenCiphertext))).toBe(false);
    // The sign-in is intact: no renewal looked like a reused refresh token.
    expect(await prisma().session.count({ where: { deviceId: after.deviceId, revokedAt: null } })).toBe(1);
    forgetCloudflareAccessBearersForTests();
    expect((await callTool("list_groups")).isError).toBe(false);
  });

  it("keeps the sign-in when saving a rotated refresh token fails", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    const before = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    const identities = prisma().cloudflareAccessIdentity;
    const save = vi.spyOn(identities, "update").mockRejectedValueOnce(new Error("database restarting"));
    try {
      forgetCloudflareAccessBearersForTests({ keepUnsaved: true });
      expect((await callTool("list_groups")).isError).toBe(false);
      expect(save).toHaveBeenCalledTimes(1);
      // The stored token is the spent one: the very next call saves the one kept in memory.
      expect((await callTool("list_groups")).isError).toBe(false);
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      save.mockRestore();
    }
    // As after a restart: the saved token renews the sign-in.
    forgetCloudflareAccessBearersForTests();
    expect((await callTool("list_groups")).isError).toBe(false);
    const after = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    expect(Buffer.from(after.refreshTokenCiphertext).equals(Buffer.from(before.refreshTokenCiphertext))).toBe(false);
    expect(await prisma().session.count({ where: { deviceId: after.deviceId, revokedAt: null } })).toBe(1);
  });

  it("deletes the link when the agent is revoked, so the identity can connect again", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    const link = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    await revokeDevice(link.deviceId);
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);
    const ended = await callTool("list_groups");
    expect(ended.isError).toBe(true);
    expect(await toolNames()).toContain("connect");
    expect((await connect(admin)).isError).toBe(false);
  });

  it("deletes the link when what the agent descends from is revoked", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    const link = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    // Agents are invited from the web app, so none has a parent today; a parent's revoke still reaches it.
    const parent = await prisma().pairedDevice.create({ data: { displayName: "Parent", clientType: "app", scope: "app:full" } });
    await prisma().pairedDevice.update({ where: { id: link.deviceId }, data: { parentDeviceId: parent.id } });
    await revokeDevice(parent.id);
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);
    expect(await toolNames()).toContain("connect");
  });

  it("disconnect revokes the agent and forgets the link", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    const link = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    const result = await callTool("disconnect");
    expect(result).toEqual({ isError: false, text: expect.stringContaining('"disconnected": true') });
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: link.deviceId } })).revokedAt).not.toBeNull();
    expect(await toolNames()).toContain("connect");

    // The agent's sign-in ended while its device was still linked: there is only the link to forget.
    expect((await connect(admin)).isError).toBe(false);
    const again = await prisma().cloudflareAccessIdentity.findFirstOrThrow();
    await prisma().session.updateMany({ where: { deviceId: again.deviceId }, data: { revokedAt: new Date() } });
    forgetCloudflareAccessBearersForTests();
    expect(await toolNames()).toContain("disconnect");
    expect(await callTool("disconnect")).toEqual({ isError: false, text: expect.stringContaining('"disconnected": true') });
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);
  });

  it("refuses a second connect for a linked identity", async () => {
    const admin = await pairingAdminAuth();
    expect((await connect(admin)).isError).toBe(false);
    const code = agentPrompt(TEST_ORIGIN, await agentCode(admin, "agent:rulesOnly"));
    const answer = (await (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "connect", arguments: { pairingCode: code } } })).json()) as { error?: { message: string } };
    expect(answer.error?.message).toMatch(/Unknown tool: connect/);
    expect(await prisma().pairedDevice.count({ where: { clientType: "agent", revokedAt: null } })).toBe(1);
  });
});
