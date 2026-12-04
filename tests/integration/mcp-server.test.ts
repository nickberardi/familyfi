import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TUNNEL_HEADER } from "@/lib/constants";
import { agentPrompt } from "@/lib/agent-prompt";
import { prisma } from "@/server/db";
import { POST as claimRoute } from "@/app/api/v1/paired/invites/[id]/claim/route";
import { POST as createInvite } from "@/app/api/v1/paired/invites/route";
import { POST as refresh } from "@/app/api/v1/auth/refresh/route";
import { GET as session } from "@/app/api/v1/auth/session/route";
import { GET as household } from "@/app/api/v1/settings/household/route";
import { GET as health } from "@/app/api/v1/health/route";
import { GET as listGroups, POST as createGroup } from "@/app/api/v1/groups/route";
import { GET as getGroup } from "@/app/api/v1/groups/[id]/route";
import { POST as unblockGroup } from "@/app/api/v1/groups/[id]/unblock/route";
import { POST as pauseGroupRule } from "@/app/api/v1/groups/[id]/rules/[ruleId]/pause/route";
import { POST as resumeGroupRule } from "@/app/api/v1/groups/[id]/rules/[ruleId]/resume/route";
import { GET as listRules } from "@/app/api/v1/rules/route";
import { GET as getChange } from "@/app/api/v1/changes/[id]/route";
import { GET as syncStatus } from "@/app/api/v1/sync/route";
import { DELETE as revokeDevice } from "@/app/api/v1/paired/devices/[id]/route";
import { GET as listPaired } from "@/app/api/v1/paired/devices/route";
import { MCP_VERSION, createConnection, createServer, createTools } from "../../mcp/familyfi-mcp.mjs";
import { request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { pairingAdminAuth, invitePhoneRequest, homeRoute } from "../helpers/pairing";
import { TEST_ORIGIN } from "../helpers/test-env";

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** The routes the MCP server calls, dispatched the way Next would, so it is tested against the real API. */
const ROUTES: [string, RegExp, string[], Handler][] = [
  ["POST", /^\/api\/v1\/paired\/invites\/([^/]+)\/claim$/, ["id"], claimRoute as Handler],
  ["POST", /^\/api\/v1\/auth\/refresh$/, [], refresh as Handler],
  ["GET", /^\/api\/v1\/auth\/session$/, [], session as Handler],
  ["GET", /^\/api\/v1\/settings\/household$/, [], household as Handler],
  ["GET", /^\/api\/v1\/health$/, [], health as Handler],
  ["GET", /^\/api\/v1\/groups$/, [], listGroups as Handler],
  ["POST", /^\/api\/v1\/groups$/, [], createGroup as Handler],
  ["GET", /^\/api\/v1\/groups\/([^/]+)$/, ["id"], getGroup as Handler],
  ["POST", /^\/api\/v1\/groups\/([^/]+)\/unblock$/, ["id"], unblockGroup as Handler],
  ["POST", /^\/api\/v1\/groups\/([^/]+)\/rules\/([^/]+)\/pause$/, ["id", "ruleId"], pauseGroupRule as Handler],
  ["POST", /^\/api\/v1\/groups\/([^/]+)\/rules\/([^/]+)\/resume$/, ["id", "ruleId"], resumeGroupRule as Handler],
  ["GET", /^\/api\/v1\/rules$/, [], listRules as Handler],
  ["GET", /^\/api\/v1\/changes\/([^/]+)$/, ["id"], getChange as Handler],
  ["GET", /^\/api\/v1\/sync$/, [], syncStatus as Handler],
  ["DELETE", /^\/api\/v1\/paired\/devices\/([^/]+)$/, ["id"], revokeDevice as Handler],
];

let calls: string[] = [];
let tunnelled = false;

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  calls.push(`${method} ${url.pathname}`);
  const headers = new Headers(init?.headers);
  headers.set("host", url.host);
  if (tunnelled) headers.set(TUNNEL_HEADER, "tunnel");
  for (const [routeMethod, pattern, names, handler] of ROUTES) {
    const match = routeMethod === method ? pattern.exec(url.pathname) : null;
    if (!match) continue;
    const params = Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
    return handler(new Request(url, { method, headers, body: init?.body }), { params: Promise.resolve(params) });
  }
  return new Response(JSON.stringify({ error: { code: "not_found", message: `No test route for ${method} ${url.pathname}` } }), { status: 404 });
}

async function agentCode(admin: SessionAuth, scope: "agent:full" | "agent:readOnly" = "agent:full"): Promise<string> {
  const response = await createInvite(
    request("/api/v1/paired/invites", { method: "POST", auth: admin, headers: { "content-type": "application/json" }, body: JSON.stringify({ clientType: "agent", displayName: "Claude Desktop", scope }) }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { invite: { code: string } }).invite.code;
}

let directory = "";
let statePath = "";

function connection(now?: () => number, fetcher: typeof fetch = fakeFetch as typeof fetch) {
  return createConnection({ statePath, fetch: fetcher, deviceName: "FamilyFi MCP on a laptop", now });
}

async function expireBearer() {
  const saved = JSON.parse(await readFile(statePath, "utf8")) as Record<string, unknown>;
  await writeFile(statePath, JSON.stringify({ ...saved, expiresAt: new Date(Date.now() - 1000).toISOString() }), { mode: 0o600 });
  return saved as { token: string; refreshToken: string; deviceId: string };
}

function server(conn = connection()) {
  return createServer({ connection: conn, tools: createTools(conn, { settleMs: 0, pollMs: 0 }) });
}

async function callTool(mcp: ReturnType<typeof createServer>, name: string, args: Record<string, unknown> = {}) {
  const answer = (await mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  const text = answer.result.content[0].text;
  return { isError: answer.result.isError === true, text, json: () => JSON.parse(text) };
}

async function toolNames(mcp: ReturnType<typeof createServer>) {
  const answer = (await mcp.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as { result: { tools: { name: string }[] } };
  return answer.result.tools.map((tool) => tool.name);
}

describe("FamilyFi MCP server", () => {
  beforeEach(async () => {
    await resetDatabase();
    calls = [];
    tunnelled = false;
    directory = await mkdtemp(path.join(tmpdir(), "familyfi-mcp-"));
    statePath = path.join(directory, "mcp.json");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("connects with the prompt Connect an agent shows, as an agent, keeping its tokens out of the conversation", async () => {
    const admin = await pairingAdminAuth();
    const code = await agentCode(admin);
    const mcp = server();
    expect(await toolNames(mcp)).toEqual(["connect", "household"]);

    const connected = await callTool(mcp, "connect", { pairingCode: agentPrompt(TEST_ORIGIN, code) });
    expect(connected.isError).toBe(false);
    expect(connected.json().connected).toMatchObject({ url: TEST_ORIGIN, deviceName: "FamilyFi MCP on a laptop", scope: "agent:full" });
    expect(calls.some((call) => /^POST \/api\/v1\/paired\/invites\/[^/]+\/claim$/.test(call))).toBe(true);

    const saved = JSON.parse(await readFile(statePath, "utf8")) as { token: string; refreshToken: string };
    expect(saved.token).toBeTruthy();
    expect(saved.refreshToken).toBeTruthy();
    expect(connected.text).not.toContain(saved.token);
    expect(connected.text).not.toContain(saved.refreshToken);
    expect((await stat(statePath)).mode & 0o077).toBe(0);

    const { devices } = (await (await listPaired(request("/api/v1/paired/devices", { auth: admin }))).json()) as { devices: { displayName: string; clientType: string; scope: string }[] };
    expect(devices).toEqual([expect.objectContaining({ clientType: "agent", scope: "agent:full" })]);

    const names = await toolNames(mcp);
    expect(names).toEqual(expect.arrayContaining(["household", "list_groups", "group_action", "rule_action", "assign_device", "api_get", "api_request", "disconnect"]));
    const home = await callTool(mcp, "household");
    expect(home.isError).toBe(false);
    expect(home.json()).toMatchObject({ connected: { scope: "agent:full" }, timezone: expect.any(String), version: expect.any(String) });
    expect(home.text).not.toContain(saved.refreshToken);
  });

  it("blocks, resumes and unblocks a group as its card does, and reports the change", async () => {
    const admin = await pairingAdminAuth();
    const conn = connection();
    await conn.connect(await agentCode(admin));
    const mcp = server(conn);
    const made = await callTool(mcp, "api_request", { method: "POST", path: "/api/v1/groups", body: { name: "Kids", kind: "family", familyRole: "child" } });
    expect(made.isError).toBe(false);
    const groupId = made.json().group.id as string;

    const paused = await callTool(mcp, "group_action", { groupId, action: "pause" });
    expect(paused.isError).toBe(false);
    const result = paused.json();
    expect(result.change).toMatchObject({ id: expect.any(String), status: expect.any(String) });
    expect(typeof result.enforcement).toBe("string");
    expect(calls).toContain(`POST /api/v1/groups/${groupId}/rules/internet/pause`);
    const recorded = await prisma().changeResult.findUniqueOrThrow({ where: { id: result.change.id } });
    expect(recorded.actorDeviceId).toBe((await conn.describe())?.deviceId);

    const resumed = await callTool(mcp, "group_action", { groupId, action: "resume" });
    expect(resumed.isError).toBe(false);
    expect(calls).toContain(`POST /api/v1/groups/${groupId}/rules/internet/resume`);

    // Blocked again, then unblocked as the card's Unblock does.
    expect((await callTool(mcp, "group_action", { groupId, action: "pause" })).isError).toBe(false);
    const unblocked = await callTool(mcp, "group_action", { groupId, action: "unblock" });
    expect(unblocked.isError).toBe(false);
    expect(calls).toContain(`POST /api/v1/groups/${groupId}/unblock`);
    // A group's internet goes through group_action only.
    expect((await callTool(mcp, "rule_action", { ruleId: "internet", groupId, action: "pause" })).text).toMatch(/group_action/);
    const groups = await callTool(mcp, "list_groups");
    expect(groups.json().groups.map((group: { id: string }) => group.id)).toContain(groupId);
  });

  it("offers a read-only agent only reads, and FamilyFi refuses its writes anyway", async () => {
    const admin = await pairingAdminAuth();
    const conn = connection();
    await conn.connect(await agentCode(admin, "agent:readOnly"));
    const mcp = server(conn);
    const names = await toolNames(mcp);
    expect(names).not.toContain("rule_action");
    expect(names).not.toContain("group_action");
    expect(names).not.toContain("api_request");
    expect(names).toEqual(expect.arrayContaining(["list_groups", "api_get", "disconnect"]));

    // Called anyway, a write is still the server's to refuse.
    const refused = await callTool(mcp, "group_action", { groupId: "nope", action: "pause" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/^403 agent_scope: /);
    const read = await callTool(mcp, "api_get", { path: "/api/v1/sync" });
    expect(read.isError).toBe(false);
  });

  it("renews an expired bearer with the rotating refresh token once, even with two copies sharing the file", async () => {
    const admin = await pairingAdminAuth();
    await connection().connect(await agentCode(admin));
    const before = await expireBearer();

    calls = [];
    const [first, second] = await Promise.all([connection().request("GET", "/api/v1/groups"), connection().request("GET", "/api/v1/groups")]);
    expect(first).toHaveProperty("groups");
    expect(second).toHaveProperty("groups");
    expect(calls.filter((call) => call === "POST /api/v1/auth/refresh")).toHaveLength(1);
    const after = JSON.parse(await readFile(statePath, "utf8")) as { refreshToken: string; deviceId: string };
    // It names its own version when it pairs and renews, as every device does from 2.3.0.
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: after.deviceId } })).appVersion).toBe(MCP_VERSION);
    expect(after.refreshToken).not.toBe(before.refreshToken);

    // The new pair keeps working.
    expect(await connection().request("GET", "/api/v1/auth/session")).toHaveProperty("session");
  });

  it("waits for another copy's slow refresh, even when its clock says the lock is minutes old, rather than send the same token", async () => {
    const admin = await pairingAdminAuth();
    await connection().connect(await agentCode(admin));
    const before = await expireBearer();

    // Copy A's refresh hangs, as on a laptop that went to sleep mid-request.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let arrived: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => (arrived = resolve));
    const slow = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/v1/auth/refresh")) {
        arrived();
        await held;
      }
      return fakeFetch(input, init);
    }) as typeof fetch;
    calls = [];
    const first = connection(undefined, slow).request("GET", "/api/v1/groups");
    await reached;

    // Copy B wakes with the lock minutes old by its clock, but its holder is alive: it waits.
    const second = connection(() => Date.now() + 5 * 60_000).request("GET", "/api/v1/groups");
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    expect(await first).toHaveProperty("groups");
    expect(await second).toHaveProperty("groups");
    expect(calls.filter((call) => call === "POST /api/v1/auth/refresh")).toHaveLength(1);
    expect((JSON.parse(await readFile(statePath, "utf8")) as { refreshToken: string }).refreshToken).not.toBe(before.refreshToken);
  });

  it("takes the lock of a copy that exited mid-refresh", async () => {
    const admin = await pairingAdminAuth();
    await connection().connect(await agentCode(admin));
    await expireBearer();
    // A process id no process has: the largest Linux allows, plus one.
    await mkdir(`${statePath}.lock`);
    await writeFile(`${statePath}.lock/owner`, "4194305:gone");
    calls = [];
    // Many copies find the same abandoned lock; one takes it over and renews, and the rest wait for it.
    const answers = await Promise.all(Array.from({ length: 8 }, () => connection().request("GET", "/api/v1/groups")));
    for (const answer of answers) expect(answer).toHaveProperty("groups");
    expect(calls.filter((call) => call === "POST /api/v1/auth/refresh")).toHaveLength(1);
    await expect(stat(`${statePath}.lock`)).rejects.toThrow();
  });

  it("says plainly when the code is spent, meant for a phone, or used through remote access", async () => {
    const admin = await pairingAdminAuth();
    const code = await agentCode(admin);
    await connection().connect(code);
    await expect(connection().connect(code)).rejects.toThrow(/used, cancelled or has expired/);

    const phone = await invitePhoneRequest(admin, { endpointId: (await homeRoute()).id });
    const phoneCode = ((await phone.json()) as { invite: { code: string } }).invite.code;
    await expect(connection().connect(phoneCode)).rejects.toThrow(/for a phone, not an agent/);

    tunnelled = true;
    await expect(connection().connect(await agentCode(admin))).rejects.toThrow(/home network/);
  });

  it("disconnects by revoking its pairing and forgetting it", async () => {
    const admin = await pairingAdminAuth();
    const conn = connection();
    const { deviceId } = await conn.connect(await agentCode(admin));
    const mcp = server(conn);
    const answer = await callTool(mcp, "disconnect");
    expect(answer.json()).toEqual({ disconnected: true });
    await expect(stat(statePath)).rejects.toThrow();
    const device = await prisma().pairedDevice.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.revokedAt).not.toBeNull();
    expect(await toolNames(mcp)).toEqual(["connect", "household"]);
  });

  it("keeps the connection when it cannot revoke it, so it can try again", async () => {
    const admin = await pairingAdminAuth();
    await connection().connect(await agentCode(admin));
    const offline = (() => Promise.reject(new Error("unreachable"))) as typeof fetch;
    await expect(connection(undefined, offline).disconnect()).rejects.toThrow(/so it is kept/);
    expect(await connection().describe()).not.toBeNull();
    expect(await connection().disconnect()).toBe(true);
  });

  it("reconnecting revokes the pairing it replaces, renewing its sign-in to do so", async () => {
    const admin = await pairingAdminAuth();
    const conn = connection();
    const first = await conn.connect(await agentCode(admin));
    await expireBearer();
    const second = await conn.connect(await agentCode(admin));
    expect(second.deviceId).not.toBe(first.deviceId);
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: first.deviceId } })).revokedAt).not.toBeNull();
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: second.deviceId } })).revokedAt).toBeNull();
  });
});
