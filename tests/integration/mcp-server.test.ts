import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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
import { DELETE as revokeDevice } from "@/app/api/v1/paired/devices/[id]/route";
import { GET as listPaired } from "@/app/api/v1/paired/devices/route";
import { createConnection, createServer, createTools } from "../../mcp/familyfi-mcp.mjs";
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

function connection(now?: () => number) {
  return createConnection({ statePath, fetch: fakeFetch as typeof fetch, deviceName: "FamilyFi MCP on a laptop", now });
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
    expect(names).toEqual(expect.arrayContaining(["household", "list_groups", "rule_action", "unblock_group", "assign_device", "api_request", "disconnect"]));
    const home = await callTool(mcp, "household");
    expect(home.isError).toBe(false);
    expect(home.json()).toMatchObject({ connected: { scope: "agent:full" }, timezone: expect.any(String), version: expect.any(String) });
    expect(home.text).not.toContain(saved.refreshToken);
  });

  it("pauses and resumes a group's internet through the group's internet rule, and reports the change", async () => {
    const admin = await pairingAdminAuth();
    const conn = connection();
    await conn.connect(await agentCode(admin));
    const mcp = server(conn);
    const made = await callTool(mcp, "api_request", { method: "POST", path: "/api/v1/groups", body: { name: "Kids", kind: "family", familyRole: "child" } });
    expect(made.isError).toBe(false);
    const groupId = made.json().group.id as string;

    const paused = await callTool(mcp, "rule_action", { ruleId: "internet", groupId, action: "pause" });
    expect(paused.isError).toBe(false);
    const result = paused.json();
    expect(result.change).toMatchObject({ id: expect.any(String), status: expect.any(String) });
    expect(typeof result.enforcement).toBe("string");
    expect(calls).toContain(`POST /api/v1/groups/${groupId}/rules/internet/pause`);
    const recorded = await prisma().changeResult.findUniqueOrThrow({ where: { id: result.change.id } });
    expect(recorded.actorDeviceId).toBe((await conn.describe())?.deviceId);

    const resumed = await callTool(mcp, "rule_action", { ruleId: "internet", groupId, action: "resume" });
    expect(resumed.isError).toBe(false);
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
    expect(names).not.toContain("unblock_group");
    expect(names).toContain("list_groups");

    const refused = await callTool(mcp, "api_request", { method: "POST", path: "/api/v1/groups", body: { name: "Kids", kind: "family", familyRole: "child" } });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/^403 agent_scope: /);
  });

  it("renews an expired bearer with the rotating refresh token once, even with two copies sharing the file", async () => {
    const admin = await pairingAdminAuth();
    await connection().connect(await agentCode(admin));
    const before = JSON.parse(await readFile(statePath, "utf8")) as { refreshToken: string; expiresAt: string };
    await writeFile(statePath, JSON.stringify({ ...before, expiresAt: new Date(Date.now() - 1000).toISOString() }), { mode: 0o600 });

    calls = [];
    const [first, second] = await Promise.all([connection().request("GET", "/api/v1/groups"), connection().request("GET", "/api/v1/groups")]);
    expect(first).toHaveProperty("groups");
    expect(second).toHaveProperty("groups");
    expect(calls.filter((call) => call === "POST /api/v1/auth/refresh")).toHaveLength(1);
    const after = JSON.parse(await readFile(statePath, "utf8")) as { refreshToken: string };
    expect(after.refreshToken).not.toBe(before.refreshToken);

    // The new pair keeps working.
    expect(await connection().request("GET", "/api/v1/auth/session")).toHaveProperty("session");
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

  it("reconnecting revokes the pairing it replaces", async () => {
    const admin = await pairingAdminAuth();
    const conn = connection();
    const first = await conn.connect(await agentCode(admin));
    const second = await conn.connect(await agentCode(admin));
    expect(second.deviceId).not.toBe(first.deviceId);
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: first.deviceId } })).revokedAt).not.toBeNull();
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: second.deviceId } })).revokedAt).toBeNull();
  });
});
