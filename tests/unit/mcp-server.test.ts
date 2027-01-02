import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { crc32, mcpBundle, mcpServerSource, storedZip } from "@/server/mcp-bundle";
import { MCP_VERSION, PROTOCOL_VERSIONS, checkedApiPath, compareVersions, createConnection, createServer, createTools, decodePairingCode, isLocalAddress, serveStdio } from "../../mcp/familyfi-mcp.mjs";

function code(payload: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

const AGENT_CODE = code({ version: 1, clientType: "agent", url: "http://10.0.0.2:3000/", code: "invite123.secret-token-value", fingerprint: "f" });

/** A server whose connection is a state file nobody has written: not connected. */
async function unconnected() {
  const directory = await mkdtemp(path.join(tmpdir(), "familyfi-mcp-unit-"));
  const connection = createConnection({ statePath: path.join(directory, "mcp.json"), fetch: (() => Promise.reject(new Error("no network"))) as typeof fetch });
  return { directory, connection, server: createServer({ connection, version: "9.9.9" }) };
}

describe("MCP pairing code", () => {
  it("finds the agent code in the prompt Connect an agent shows", () => {
    const prompt = `Read http://10.0.0.2:3000/agents.md and follow it to connect to my FamilyFi. My pairing code is ${AGENT_CODE}`;
    expect(decodePairingCode(prompt)).toEqual({ url: "http://10.0.0.2:3000", inviteId: "invite123", token: "secret-token-value" });
    expect(decodePairingCode(AGENT_CODE).inviteId).toBe("invite123");
  });

  it("refuses a phone's code and text with no code", () => {
    expect(() => decodePairingCode(code({ version: 1, clientType: "app", url: "https://x", code: "a.b", fingerprint: "f" }).padEnd(40, "A"))).toThrow(/phone/);
    expect(() => decodePairingCode("hello")).toThrow(/not a FamilyFi agent pairing code/);
  });
});

describe("MCP API paths", () => {
  it("reaches only the API and the contract, however the path is spelled", () => {
    expect(checkedApiPath("/api/v1/rules?groupId=a")).toBe("/api/v1/rules?groupId=a");
    expect(checkedApiPath("/openapi")).toBe("/openapi");
    for (const path of ["/api/v1/../../agents.md", "/api/v1/%2e%2e/%2e%2e/login", "//evil.example/api/v1/x", "http://evil.example/api/v1/x", "/openapi/x", "/login"]) {
      expect(() => checkedApiPath(path)).toThrow(/under \/api\/v1\//);
    }
  });
});

describe("MCP protocol", () => {
  it("negotiates a revision it speaks and lists only connect and household before it is connected", async () => {
    const { directory, server } = await unconnected();
    try {
      const init = (await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })) as {
        result: { protocolVersion: string; serverInfo: { name: string; version: string }; capabilities: unknown; instructions: string };
      };
      expect(init.result.protocolVersion).toBe("2025-06-18");
      expect(init.result.serverInfo).toMatchObject({ name: "familyfi", version: "9.9.9" });
      expect(init.result.capabilities).toEqual({ tools: { listChanged: true } });
      expect(init.result.instructions).toMatch(/Confirm with the person/);

      const future = (await server.handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } })) as { result: { protocolVersion: string } };
      expect(future.result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);

      expect(await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
      expect(await server.handle({ jsonrpc: "2.0", id: 3, method: "ping" })).toEqual({ jsonrpc: "2.0", id: 3, result: {} });
      expect(await server.handle({ jsonrpc: "2.0", id: 4, method: "resources/list" })).toMatchObject({ error: { code: -32601 } });

      const list = (await server.handle({ jsonrpc: "2.0", id: 5, method: "tools/list" })) as { result: { tools: { name: string; inputSchema: { type: string } }[] } };
      expect(list.result.tools.map((tool) => tool.name)).toEqual(["connect", "household"]);
      expect(list.result.tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);

      const status = (await server.handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "household", arguments: {} } })) as { result: { content: { text: string }[] } };
      expect(JSON.parse(status.result.content[0].text)).toMatchObject({ connected: false });

      const call = (await server.handle({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "list_groups", arguments: {} } })) as { result: { isError: boolean; content: { text: string }[] } };
      expect(call.result.isError).toBe(true);
      expect(call.result.content[0].text).toMatch(/Not connected to FamilyFi yet/);

      expect(await server.handle({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "nope" } })).toMatchObject({ error: { code: -32602 } });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("lists each scope's tools: rules only gets the group and rule actions, only full access the rest", async () => {
    const names = async (scope: string, remote: boolean) => {
      const connection = { describe: async () => ({ url: "https://x", deviceId: "d", deviceName: "n", scope }), request: async () => ({}) };
      const server = createServer({ connection, tools: createTools(connection, { remote }) });
      const list = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as { result: { tools: { name: string }[] } };
      return list.result.tools.map((tool) => tool.name);
    };
    const reads = ["household", "list_groups", "get_group", "list_rules", "list_devices", "get_change", "draft_rule", "api_get"];
    expect(await names("agent:readOnly", true)).toEqual(reads);
    expect(await names("agent:rulesOnly", true)).toEqual([...reads.slice(0, 6), "group_action", "rule_action", "draft_rule", "api_get"]);
    expect(await names("agent:full", true)).toEqual([...reads.slice(0, 6), "group_action", "rule_action", "draft_rule", "assign_device", "api_get", "api_request"]);
    // At the MCP address the connection is the caller's own sign-in: no connect or disconnect.
    expect(await names("agent:full", false)).toEqual(["connect", ...reads.slice(0, 6), "group_action", "rule_action", "draft_rule", "assign_device", "api_get", "api_request", "disconnect"]);
  });

  it("refuses an argument its action doesn't take, sending nothing", async () => {
    const sent: unknown[] = [];
    const connection = { describe: async () => ({ url: "https://x", deviceId: "d", deviceName: "n", scope: "agent:rulesOnly" }), request: async (...call: unknown[]) => (sent.push(call), {}) };
    const server = createServer({ connection, tools: createTools(connection, { remote: true }) });
    const until = "2099-01-01T00:00:00Z";
    const calls: [string, object, RegExp][] = [
      ["group_action", { groupId: "g", action: "resume", of: "block", until }, /resume takes no until/],
      ["group_action", { groupId: "g", action: "unblock", of: "block" }, /unblock takes no of/],
      ["group_action", { groupId: "g", action: "block", minutes: 30 }, /block takes no minutes/],
      ["rule_action", { ruleId: "r", action: "resume", until }, /resume takes no until/],
      ["rule_action", { ruleId: "r", action: "pause", minutes: 30 }, /pause takes no minutes/],
      ["rule_action", { ruleId: "r", action: "pause", enabled: false }, /pause takes no enabled/],
      // A client that kept 2.x's tools: this was for one group, and must not reach them all.
      ["rule_action", { ruleId: "r", action: "pause", groupId: "g" }, /rule_action takes no groupId/],
    ];
    for (const [name, args, says] of calls) {
      const answer = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as { result: { isError: boolean; content: { text: string }[] } };
      expect(answer.result.isError).toBe(true);
      expect(answer.result.content[0].text).toMatch(says);
    }
    expect(sent).toEqual([]);
  });

  it("frames one JSON-RPC message per line on stdout", async () => {
    const { directory, server } = await unconnected();
    try {
      const input = new PassThrough();
      const output = new PassThrough();
      const lines: string[] = [];
      output.on("data", (chunk: Buffer) => lines.push(...chunk.toString().split("\n").filter(Boolean)));
      serveStdio(server, input, output);
      input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
      input.write("not json\n");
      input.write(`${JSON.stringify([{ jsonrpc: "2.0", id: 2, method: "ping" }])}\n`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Each answer is sent when it is ready, so the order may differ.
      expect(lines).toHaveLength(3);
      expect(lines.map((line) => JSON.parse(line))).toEqual(expect.arrayContaining([
        { jsonrpc: "2.0", id: 1, result: {} },
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } },
      ]));
      input.end();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("MCP conditional reads", () => {
  it("sends a read's tag back and answers its kept body on a 304; writes are never tagged", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "familyfi-mcp-unit-"));
    try {
      const statePath = path.join(directory, "mcp.json");
      await writeFile(statePath, JSON.stringify({ url: "http://10.0.0.2:3000", token: "bearer", refreshToken: "refresh", expiresAt: "2099-01-01T00:00:00Z" }));
      const sent: { method: string; tag: string | null }[] = [];
      const fetchImpl = (async (_url: string, init: RequestInit) => {
        const tag = new Headers(init.headers).get("if-none-match");
        sent.push({ method: init.method ?? "GET", tag });
        if (init.method === "GET" && tag === 'W/"rules-1"') return new Response(null, { status: 304, headers: { etag: 'W/"rules-1"' } });
        return new Response(JSON.stringify({ rules: [{ id: "r-bed" }] }), { status: 200, headers: { etag: 'W/"rules-1"' } });
      }) as unknown as typeof fetch;
      const connection = createConnection({ statePath, fetch: fetchImpl });
      const first = await connection.request("GET", "/api/v1/rules");
      expect(await connection.request("GET", "/api/v1/rules")).toBe(first);
      await connection.request("POST", "/api/v1/rules", {});
      expect(sent).toEqual([
        { method: "GET", tag: null },
        { method: "GET", tag: 'W/"rules-1"' },
        { method: "POST", tag: null },
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("MCP connect when FamilyFi can't be reached", () => {
  /** Node's fetch: "fetch failed", with the system's reason in `cause`. */
  function failing(code: string) {
    return (() => Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error(`connect ${code} 10.0.0.2:3000`), { code }) }))) as unknown as typeof fetch;
  }

  async function connectWith(fetchImpl: typeof fetch, platform: string) {
    const directory = await mkdtemp(path.join(tmpdir(), "familyfi-mcp-unit-"));
    try {
      const connection = createConnection({ statePath: path.join(directory, "mcp.json"), fetch: fetchImpl, platform });
      return await connection.connect(AGENT_CODE).then(
        () => "connected",
        (error: Error) => error.message,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  it("names the system's reason, says the code is unspent, and on a Mac points at Local Network", async () => {
    const mac = await connectWith(failing("EHOSTUNREACH"), "darwin");
    expect(mac).toMatch(/fetch failed: EHOSTUNREACH/);
    expect(mac).toMatch(/Privacy & Security, Local Network/);
    expect(mac).toMatch(/pairing code was not used: call connect again with the same code/);

    const linux = await connectWith(failing("EHOSTUNREACH"), "linux");
    expect(linux).toMatch(/Check this computer is on the home network/);
    expect(linux).not.toMatch(/Local Network/);

    expect(await connectWith(failing("ECONNREFUSED"), "darwin")).toMatch(/check FamilyFi is running/);

    // A reset after the claim was sent may have spent the code: never promise it is unused.
    const reset = await connectWith(failing("ECONNRESET"), "darwin");
    expect(reset).toMatch(/may have been used/);
    expect(reset).not.toMatch(/was not used/);
  });

  it("tells home addresses from public ones", () => {
    for (const host of ["10.1.2.23", "172.20.0.1", "192.168.1.5", "169.254.0.9", "[fd00::1]", "nas.local", "nas.home.arpa", "nas"]) expect(isLocalAddress(host)).toBe(true);
    for (const host of ["localhost", "8.8.8.8", "172.32.0.1", "familyfi.example.com", "[2001:db8::1]"]) expect(isLocalAddress(host)).toBe(false);
  });
});

describe("MCP server version", () => {
  it("compares releases by number", () => {
    expect(compareVersions("2.2.5", "2.3.0")).toBe(-1);
    expect(compareVersions("2.10.0", "2.9.9")).toBe(1);
    expect(compareVersions("2.3.0-rc.1", "2.3.0")).toBe(0);
  });

  it("household says when this copy is older than FamilyFi, and only for a copy on a computer", async () => {
    const household = async (version: string, remote?: boolean) => {
      const connection = {
        describe: async () => ({ url: "http://10.0.0.2:3000", deviceId: "d", deviceName: "n", scope: "agent:readOnly" }),
        request: async (_method: string, apiPath: string) => (apiPath === "/api/v1/health" ? { version, apiVersion: "2.3.0" } : {}),
      };
      const tool = createTools(connection, { remote }).find((candidate) => candidate.name === "household")!;
      return (await tool.run({})) as { mcpServer?: string; update?: string };
    };
    const newer = await household("99.0.0");
    expect(newer.mcpServer).toBe(MCP_VERSION);
    expect(newer.update).toMatch(/older than FamilyFi 99\.0\.0/);
    expect(newer.update).toContain("http://10.0.0.2:3000/mcp/familyfi.mcpb");
    expect((await household(MCP_VERSION)).update).toBeUndefined();
    const remote = await household("99.0.0", true);
    expect(remote.mcpServer).toBe(MCP_VERSION);
    expect(remote.update).toBeUndefined();
    expect((await household("99.0.0", "cloudflare-access" as unknown as boolean)).update).toBeUndefined();
  });
});

describe("Claude Desktop extension", () => {
  it("is a zip any unzip reads, holding the MCPB manifest and the server", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "familyfi-mcpb-"));
    try {
      const file = path.join(directory, "FamilyFi.mcpb");
      await writeFile(file, await mcpBundle());
      const read = (name: string) => execFileSync("python3", ["-I", "-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; sys.stdout.buffer.write(z.read(sys.argv[2]))", file, name]);
      const manifest = JSON.parse(read("manifest.json").toString()) as Record<string, unknown> & { server: { type: string; entry_point: string; mcp_config: { command: string; args: string[] } } };
      expect(manifest).toMatchObject({ manifest_version: "0.3", name: "familyfi", author: { name: "FamilyFi" } });
      expect(manifest.server).toEqual({ type: "node", entry_point: "server/familyfi-mcp.mjs", mcp_config: { command: "node", args: ["${__dirname}/server/familyfi-mcp.mjs"] } });
      expect(read("server/familyfi-mcp.mjs").equals(await mcpServerSource())).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
    expect(storedZip([]).readUInt32LE(0)).toBe(0x06054b50);
  });

  it("serves the server and extension without a session, as it does the agent guide", () => {
    for (const pathname of ["/mcp/familyfi-mcp.mjs", "/mcp/familyfi.mcpb", "/agents.md", "/.well-known/oauth-protected-resource/api/v1/mcp", "/.well-known/oauth-authorization-server/api/v1/oauth", "/.well-known/oauth-authorization-server"]) {
      const response = proxy(new NextRequest(`http://familyfi.test${pathname}`));
      expect(response.headers.get("location")).toBeNull();
    }
    expect(proxy(new NextRequest("http://familyfi.test/mcp/other")).headers.get("location")).toMatch(/\/login$/);
  });
});
