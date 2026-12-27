import type { ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as getTunnelRoute, PUT as setTunnelRoute } from "@/app/api/v1/connection/tunnel/route";
import { encryptSecret } from "@/server/crypto";
import { prisma } from "@/server/db";
import { remoteStatus } from "@/lib/connection-routes";
import type { RemoteAccess } from "@/lib/types";
import { changeRemoteAccess, householdRoutePublished, noteRouteReached, RemoteAccessBody, remoteAccessState, renewLeaseForTests, resetRouteCheckForTests, restartTunnelForTests, resumeRemoteAccess, setRemoteAccess, startRemoteAccessPort } from "@/server/tunnel/remote-access";
import { answered } from "../helpers/answered";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { inLanguage } from "../helpers/language";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const FAKE = path.join(process.cwd(), "tests/fixtures/cloudflared/cloudflared");

type Tunnel = RemoteAccess;
type DnsRecord = { id: string; type: string; name: string; content: string };

const FIRST_TUNNEL = "11111111-2222-3333-4444-555555555555";
const SECOND_TUNNEL = "11111111-2222-3333-4444-555555555556";

describe("remote access", () => {
  let dir: string;
  let log: string;
  let auth: SessionAuth;
  const saved = process.env.CLOUDFLARED_BIN;
  const savedApi = process.env.CLOUDFLARE_API_URL;

  /** A stand-in for Cloudflare's DNS API: zone `zone-1` is example.com, and `dnsFailure` makes every call fail with that status. */
  let dns: Server;
  let records: DnsRecord[] = [];
  let dnsFailure: number | null = null;
  let dnsCalls: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "familyfi-fake-cf-"));
    log = path.join(dir, "calls.log");
    // FamilyFi gives cloudflared a minimal environment, so the log path is baked into a wrapper. The
    // sign-in link shows for a second, not the browser tests' four: waitFor polls every 100 ms.
    const wrapper = path.join(dir, "cloudflared");
    writeFileSync(wrapper, `#!/bin/sh\nFAKE_CLOUDFLARED_LOG='${log}' FAKE_CLOUDFLARED_LOGIN_SECONDS=1 exec '${FAKE}' "$@"\n`);
    chmodSync(wrapper, 0o755);
    process.env.CLOUDFLARED_BIN = wrapper;

    dns = createServer((req, res) => {
      const url = new URL(req.url!, "http://dns.test");
      dnsCalls.push(`${req.method} ${url.pathname}${url.search} ${req.headers.authorization}`);
      const answer = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (dnsFailure) return answer(dnsFailure, { success: false, errors: [{ message: "Authentication error" }] });
      if (url.pathname === "/zones/zone-1") return answer(200, { success: true, result: { id: "zone-1", name: "example.com" } });
      if (url.pathname === "/zones/zone-1/dns_records" && req.method === "GET") {
        const [type, content, name] = [url.searchParams.get("type"), url.searchParams.get("content"), url.searchParams.get("name")];
        return answer(200, { success: true, result: records.filter((r) => r.type === type && r.content === content && (!name || r.name === name)) });
      }
      const id = url.pathname.match(/^\/zones\/zone-1\/dns_records\/(.+)$/)?.[1];
      if (id && req.method === "DELETE") {
        const gone = records.find((r) => r.id === id);
        records = records.filter((r) => r.id !== id);
        if (gone && !records.some((r) => r.name === gone.name)) rmSync(path.join(dir, "dns", gone.name), { force: true });
        return answer(200, { success: true, result: { id } });
      }
      answer(404, { success: false, errors: [{ message: "not found" }] });
    });
    await new Promise<void>((resolve) => dns.listen(0, "127.0.0.1", resolve));
    process.env.CLOUDFLARE_API_URL = `http://127.0.0.1:${(dns.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    process.env.CLOUDFLARED_BIN = saved;
    if (savedApi === undefined) delete process.env.CLOUDFLARE_API_URL;
    else process.env.CLOUDFLARE_API_URL = savedApi;
    await new Promise((resolve) => dns.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await resetDatabase();
    rmSync(log, { force: true });
    for (const file of ["dns", "quick-hold", "tunnels", "created", "legacy-cert", "list-broken", "delete-fails", "create-fails", "route-fails", "login-fails", "login-slow"]) rmSync(path.join(dir, file), { force: true, recursive: true });
    records = [];
    dnsFailure = null;
    dnsCalls = [];
    const response = await login(request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }) }));
    auth = authFromLogin(response);
  });

  afterEach(async () => {
    await put({ mode: "off" });
  });

  async function put(body: unknown) {
    // A body the request schema refuses goes through the route, whose refusal that is.
    const parsed = RemoteAccessBody.safeParse(body);
    if (parsed.success) return answered("PUT /api/v1/connection/tunnel", async () => ({ tunnel: await changeRemoteAccess(parsed.data) }));
    return setTunnelRoute(request("/api/v1/connection/tunnel", { method: "PUT", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  }

  async function state(): Promise<Tunnel> {
    return ((await (await answered("GET /api/v1/connection/tunnel", async () => ({ tunnel: await remoteAccessState() }))).json()) as { tunnel: Tunnel }).tunnel;
  }

  /** The routes phones are handed: every enabled one, which must be the published one or none. */
  async function publishedIds(): Promise<string[]> {
    return (await prisma().connectionEndpoint.findMany({ where: { enabled: true }, select: { id: true } })).map((route) => route.id);
  }

  /** A route the household runs. Enabled by default, like a leftover the next switch must turn off. */
  async function ownRoute(url: string, transport: "lan" | "tailscale" | "cloudflare" = "lan", enabled = true) {
    return prisma().connectionEndpoint.create({ data: { url, transport, trustMode: "system", enabled } });
  }

  /** The pid of the tunnel process the stand-in cloudflared most recently started. */
  function lastTunnelPid(): number {
    const pids = readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("pid: "));
    return Number(pids.at(-1)!.slice(5));
  }

  function cloudflaredRuns(): string {
    return (existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").filter((line) => line.startsWith("argv: tunnel")).join("\n");
  }

  async function waitFor(check: (tunnel: Tunnel) => boolean, label: string, tries = 80): Promise<Tunnel> {
    for (let i = 0; i < tries; i++) {
      const current = await state();
      if (check(current)) return current;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`timed out waiting for ${label}: ${JSON.stringify(await state())}`);
  }

  it("signs in once, keeps only the tunnel key, and runs on the permanent address", async () => {
    const started = await put({ mode: "named", hostname: "FamilyFi.Example.com" });
    expect(started.status).toBe(200);

    const signingIn = await waitFor((t) => t.loginUrl !== null, "the Cloudflare link");
    expect(signingIn.status).toBe("signing-in");
    expect(signingIn.loginUrl).toMatch(/^https:\/\/dash\.cloudflare\.com\/argotunnel/);

    // Between the sign-in and the tunnel running, setup is never reported as off.
    const seen = new Set<string>();
    const running = await waitFor((t) => {
      seen.add(t.status);
      return t.status === "running";
    }, "the tunnel");
    expect(seen.has("off")).toBe(false);
    expect(running).toMatchObject({ mode: "named", hostname: "familyfi.example.com", url: "https://familyfi.example.com", loginUrl: null });

    // The domain route holds its own tunnel key, encrypted, and is the one route published.
    const route = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: running.endpointId! } });
    expect(route).toMatchObject({ url: "https://familyfi.example.com", kind: "domain", transport: "cloudflare", trustMode: "system", enabled: true });
    expect(Buffer.from(route.tunnelCredentialCiphertext!).toString("utf8")).not.toContain("TunnelSecret");
    expect(await publishedIds()).toEqual([route.id]);

    const calls = readFileSync(log, "utf8");
    // DNS is routed without --overwrite-dns: an existing record is never replaced.
    expect(calls).toMatch(/argv: tunnel --origincert \S+ route dns 11111111-2222-3333-4444-555555555555 familyfi\.example\.com/);
    expect(calls).not.toContain("overwrite-dns");
    // The running tunnel gets its key through the environment and nothing else of ours.
    expect(calls).toContain('"TunnelID":"11111111-2222-3333-4444-555555555555"');
    expect(calls).toContain("leaked-key: none");
    // The account-wide login certificate did not outlive setup.
    const setupHome = calls.split("\n").find((line) => line.startsWith("home:") && line.includes("setup"))!.slice(6);
    expect(existsSync(path.join(setupHome, ".cloudflared", "cert.pem"))).toBe(false);
  });

  it("runs an existing domain again without another sign-in, and forgets it on request", async () => {
    await put({ mode: "named", hostname: "familyfi.example.com" });
    await waitFor((t) => t.status === "running", "the tunnel");
    await put({ mode: "off" });
    rmSync(log, { force: true });

    await put({ mode: "named" });
    await waitFor((t) => t.status === "running", "the tunnel again");
    expect(readFileSync(log, "utf8")).not.toContain("tunnel login");

    addRecord(tunnelRecord("our-record", "familyfi.example.com", FIRST_TUNNEL));
    await put({ mode: "off", forget: true });
    // Forgetting deletes the domain route, and its tunnel key with it, straight away.
    expect(await prisma().connectionEndpoint.count({ where: { kind: "domain" } })).toBe(0);
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ remoteEndpointId: null });
    // Then one more Cloudflare sign-in lets FamilyFi delete its tunnel and DNS record there.
    const signingIn = await waitFor((t) => t.loginUrl !== null, "the Cloudflare link for Forget");
    expect(signingIn).toMatchObject({ mode: "off", status: "signing-in", hostname: null, endpointId: null });
    expect(await waitFor((t) => t.status === "off", "the cleanup", 150)).toMatchObject({ mode: "off", error: null, loginUrl: null });
    expect(records).toEqual([]);
    expect(accountTunnels()).toEqual([]);
    expect(readFileSync(log, "utf8")).toMatch(new RegExp(`argv: tunnel --origincert \\S+ delete -f ${FIRST_TUNNEL}`));
  });

  it("removes a skipped Forget's record when another hostname is connected, so the first can come back", async () => {
    await connect("familyfi.example.com");
    addRecord(tunnelRecord("forgotten-record", "familyfi.example.com", FIRST_TUNNEL));
    await put({ mode: "off", forget: true });
    await put({ mode: "off" });

    // The forgotten tunnel is found by name, and its record by what it points at.
    expect((await connect("home.example.com")).error).toBeNull();
    expect(records).toEqual([]);
    expect(accountTunnels()).toEqual([SECOND_TUNNEL]);
    // So the first hostname is free to connect again.
    expect((await connect("familyfi.example.com", "the first hostname again")).error).toBeNull();
  });

  it("leaves Cloudflare alone when Forget's sign-in is cancelled", async () => {
    await connect("familyfi.example.com");
    // The sign-in lasts four seconds, so the cancel below always lands while it is still open.
    writeFileSync(path.join(dir, "login-slow"), "");
    await put({ mode: "off", forget: true });
    await waitFor((t) => t.loginUrl !== null, "the Cloudflare link for Forget");
    // Cancel: the domain stays forgotten, and nothing is touched in Cloudflare.
    await put({ mode: "off" });
    await never((t) => t.status !== "off" || t.error !== null);
    expect(accountTunnels()).toEqual([FIRST_TUNNEL]);
  });

  it("finds a forgotten domain's tunnels by name when its credential can't be read", async () => {
    await connect("familyfi.example.com");
    addRecord(tunnelRecord("our-record", "familyfi.example.com", FIRST_TUNNEL));
    await unreadableCredential();
    await put({ mode: "off", forget: true });
    expect(await waitFor((t) => t.status === "off", "the cleanup", 150)).toMatchObject({ error: null });
    expect(accountTunnels()).toEqual([]);
    expect(records).toEqual([]);
    // Found by name, so not forced: a tunnel someone else still runs would not be deleted.
    expect(readFileSync(log, "utf8")).toMatch(new RegExp(`argv: tunnel --origincert \\S+ delete ${FIRST_TUNNEL}`));
  });

  it("reports a failed Forget sign-in", async () => {
    await connect("familyfi.example.com");
    writeFileSync(path.join(dir, "login-fails"), "");
    await put({ mode: "off", forget: true });
    const left = await waitFor((t) => t.status === "off" && t.error !== null, "the leftover note", 150);
    expect(left.error).toBe("Cloudflare sign-in did not finish. The tunnel and DNS record for familyfi.example.com stay in your Cloudflare account; delete them there.");
  });

  it("refuses to take over a hostname that already has a DNS record", async () => {
    await put({ mode: "named", hostname: "taken.example.com" });
    const failed = await waitFor((t) => t.status === "error", "the DNS refusal");
    expect(failed.error).toContain("already has a DNS record");
    expect(failed.mode).toBe("off");
    expect(await prisma().connectionEndpoint.count({ where: { kind: "domain" } })).toBe(0);
    // The tunnel it had just created is deleted again rather than left behind.
    expect(readFileSync(log, "utf8")).toMatch(/argv: tunnel --origincert \S+ delete 11111111-2222-3333-4444-555555555555/);
  });

  it("never runs a second tunnel while another FamilyFi process holds the lease", async () => {
    await prisma().reconciliationLock.create({ data: { id: "tunnel", owner: "some-other-process", expiresAt: new Date(Date.now() + 60_000) } });
    await put({ mode: "quick" });
    const refused = await waitFor((t) => t.status === "error", "the refusal");
    expect(refused.error).toContain("Another FamilyFi process");
    expect(existsSync(log) ? readFileSync(log, "utf8") : "").not.toMatch(/argv: tunnel .*--url/);

    // Once the lease is released (or expires), this process may run the tunnel.
    await prisma().reconciliationLock.update({ where: { id: "tunnel" }, data: { expiresAt: new Date(0) } });
    await put({ mode: "quick" });
    await waitFor((t) => t.status === "running", "the tunnel after the lease freed up");
  });

  it("rejects hostnames that are not on a household domain", async () => {
    for (const hostname of ["localhost", "x.trycloudflare.com", "bad host.example.com", "https://familyfi.example.com"]) {
      expect((await put({ mode: "named", hostname })).status).toBe(400);
    }
    expect((await put({ mode: "named" })).status).toBe(400);
  });
  it("publishes exactly one route for each choice and turns the rest off", async () => {
    const home = await ownRoute("https://192.168.1.10:8443");
    const tailnet = await ownRoute("https://familyfi.tail1234.ts.net", "tailscale");
    await ownRoute("https://leftover.home");

    // A route the household runs is published straight away, with no tunnel behind it.
    const own = await put({ mode: "named", endpointId: home.id });
    expect(own.status).toBe(200);
    expect(await state()).toMatchObject({ mode: "named", status: "running", url: "https://192.168.1.10:8443", endpointId: home.id, error: null });
    expect(await publishedIds()).toEqual([home.id]);
    expect(cloudflaredRuns()).toBe("");

    // A quick tunnel's route waits for the tunnel, then is the only one on.
    const held = await heldQuickTunnel();
    expect(await publishedIds()).toEqual([]);
    process.kill(held, "SIGUSR1");
    const quick = await waitFor((t) => t.status === "running", "the quick tunnel");
    expect(quick).toMatchObject({ mode: "quick", url: "https://fake-quick-tunnel-demo.trycloudflare.com" });
    const quickRoute = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: quick.endpointId! } });
    expect(quickRoute).toMatchObject({ kind: "quick", transport: "cloudflare", url: quick.url });
    expect(await publishedIds()).toEqual([quickRoute.id]);

    // Switching to another route of the household's stops the tunnel; its route stays for next time.
    await put({ mode: "named", endpointId: tailnet.id });
    expect(await state()).toMatchObject({ mode: "named", status: "running", endpointId: tailnet.id });
    expect(await publishedIds()).toEqual([tailnet.id]);
    expect(await prisma().connectionEndpoint.count({ where: { kind: "quick" } })).toBe(1);

    // A second quick tunnel reuses the same route rather than adding another.
    await put({ mode: "quick" });
    expect((await waitFor((t) => t.status === "running", "the quick tunnel again")).endpointId).toBe(quickRoute.id);

    await put({ mode: "off" });
    expect(await state()).toMatchObject({ mode: "off", status: "off", endpointId: null });
    expect(await publishedIds()).toEqual([]);
  });

  it("publishes only a route the household runs, never one FamilyFi's tunnel owns", async () => {
    await put({ mode: "quick" });
    const quick = await waitFor((t) => t.status === "running", "the quick tunnel");
    const home = await ownRoute("https://192.168.1.10:8443", "lan", false);

    const owned = await put({ mode: "named", endpointId: quick.endpointId });
    expect(owned.status).toBe(400);
    // The domain FamilyFi's tunnel runs is Cloudflare Automatic, not the My domain choice.
    expect((await owned.json()).error).toMatchObject({ code: "invalid_tunnel", message: expect.stringContaining("Cloudflare Automatic") });
    expect((await put({ mode: "named", endpointId: "no-such-route" })).status).toBe(400);
    expect((await put({ mode: "named", endpointId: home.id, hostname: "familyfi.example.com" })).status).toBe(400);
    expect((await put({ mode: "named", hostname: "localhost" })).status).toBe(400);
    // None of the refusals touched what was published, or stopped the tunnel behind it.
    expect(await publishedIds()).toEqual([quick.endpointId]);
    expect(await state()).toMatchObject({ mode: "quick", status: "running", url: quick.url });
  });

  it("opens the remote access port only while a route the household runs is published", async () => {
    const open = async () => {
      resetRouteCheckForTests();
      return householdRoutePublished();
    };
    expect(await open()).toBe(false);
    await put({ mode: "quick" });
    await waitFor((t) => t.status === "running", "the quick tunnel");
    // FamilyFi's own tunnel reaches the gateway on loopback; the published port stays shut.
    expect(await open()).toBe(false);
    const home = await ownRoute("https://203.0.113.10:8443", "lan", false);
    expect((await put({ mode: "named", endpointId: home.id })).status).toBe(200);
    expect(await open()).toBe(true);
    expect((await put({ mode: "off" })).status).toBe(200);
    expect(await open()).toBe(false);
    // An address of their own for AI assistants opens it too.
    await prisma().household.update({ where: { id: "default" }, data: { assistantMode: "myDomain", assistantUrl: "https://agents.example.com" } });
    expect(await open()).toBe(true);
  });

  it("serves the phone gateway on the remote access port once a household route is published", async () => {
    const app = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const savedPort = process.env.PORT;
    process.env.PORT = String((app.address() as AddressInfo).port);
    const gateway = await startRemoteAccessPort(0);
    const get = () =>
      new Promise<number | "closed">((resolve) => {
        const req = httpRequest({ host: "127.0.0.1", port: gateway.port, path: "/api/v1/connection/identity" }, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        });
        req.on("error", () => resolve("closed"));
        req.end();
      });
    try {
      resetRouteCheckForTests();
      expect(await get()).toBe("closed");
      const home = await ownRoute("https://203.0.113.10:8443", "lan", false);
      expect((await put({ mode: "named", endpointId: home.id })).status).toBe(200);
      resetRouteCheckForTests();
      expect(await get()).toBe(200);
    } finally {
      if (savedPort === undefined) delete process.env.PORT;
      else process.env.PORT = savedPort;
      await new Promise((resolve) => gateway.server.close(resolve));
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it("answers assistants at their own hostname whatever devices publish, and only the MCP address there", async () => {
    const seen: (string | undefined)[] = [];
    const app = createServer((req, res) => {
      seen.push(req.headers["x-familyfi-assistant"] as string | undefined);
      res.end("ok");
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const savedPort = process.env.PORT;
    process.env.PORT = String((app.address() as AddressInfo).port);
    const gateway = await startRemoteAccessPort(0);
    const send = (method: string, path: string, headers: Record<string, string>) =>
      new Promise<number | "closed">((resolve) => {
        const req = httpRequest({ host: "127.0.0.1", port: gateway.port, method, path, headers }, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        });
        req.on("error", () => resolve("closed"));
        req.end();
      });
    const assistant = (data: object) => prisma().household.update({ where: { id: "default" }, data });
    try {
      // Cloudflare Access: nothing is published to devices, yet the assistant's hostname answers, marked.
      await assistant({ assistantMode: "cloudflare", assistantUrl: "https://mcp.example.com", assistantTeamDomain: "household.cloudflareaccess.com", assistantAud: "a".repeat(64) });
      resetRouteCheckForTests();
      expect(await send("GET", "/api/v1/groups", { host: "home.example.com" })).toBe("closed");
      expect(await send("GET", "/api/v1/groups", { host: "mcp.example.com" })).toBe(404);
      expect(await send("GET", "/api/v1/oauth/authorize", { host: "mcp.example.com" })).toBe(404);
      expect(seen).toEqual([]);
      expect(await send("POST", "/api/v1/mcp", { host: "mcp.example.com" })).toBe(200);
      expect(seen).toEqual(["1"]);

      // My domain: the MCP address and FamilyFi's own OAuth sign-in, marked as its own, also behind a reverse proxy.
      await assistant({ assistantMode: "myDomain", assistantUrl: "https://agents.example.com" });
      resetRouteCheckForTests();
      expect(await send("POST", "/api/v1/mcp", { host: "agents.example.com" })).toBe(200);
      expect(await send("GET", "/api/v1/oauth/authorize?client_id=x", { host: "127.0.0.1", "x-forwarded-host": "agents.example.com" })).toBe(200);
      expect(await send("GET", "/.well-known/oauth-protected-resource/api/v1/mcp", { host: "agents.example.com" })).toBe(200);
      expect(await send("GET", "/api/v1/groups", { host: "agents.example.com" })).toBe(404);
      expect(await send("GET", "/", { host: "agents.example.com" })).toBe(404);
      expect(await send("POST", "/api/v1/mcp", { host: "mcp.example.com" })).toBe("closed");
      expect(seen).toEqual(["1", "own", "own", "own"]);

      // With a route published, every other hostname is a device's again.
      const route = await ownRoute("https://home.example.com", "cloudflare", false);
      expect((await put({ mode: "named", endpointId: route.id })).status).toBe(200);
      resetRouteCheckForTests();
      expect(await send("GET", "/api/v1/groups", { host: "home.example.com" })).toBe(200);
      expect(await send("GET", "/api/v1/groups", { host: "agents.example.com" })).toBe(404);

      // Off: the port answers devices only, and shuts once they are off too.
      await assistant({ assistantMode: "off" });
      resetRouteCheckForTests();
      expect(await send("GET", "/api/v1/groups", { host: "agents.example.com" })).toBe(200);
      expect((await put({ mode: "off" })).status).toBe(200);
      resetRouteCheckForTests();
      expect(await send("POST", "/api/v1/mcp", { host: "agents.example.com" })).toBe("closed");
    } finally {
      if (savedPort === undefined) delete process.env.PORT;
      else process.env.PORT = savedPort;
      await new Promise((resolve) => gateway.server.close(resolve));
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it("never says a route the household runs is On without evidence, and records a phone coming in through it", async () => {
    const app = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const savedPort = process.env.PORT;
    process.env.PORT = String((app.address() as AddressInfo).port);
    const gateway = await startRemoteAccessPort(0);
    const get = (headers: Record<string, string> = {}) =>
      new Promise<void>((resolve) => {
        // While the port is shut it closes the connection unanswered.
        httpRequest({ host: "127.0.0.1", port: gateway.port, path: "/api/v1/auth/session", headers }, (res) => res.resume().on("end", resolve)).on("error", () => resolve()).end();
      });
    const reachedAt = async () => (await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: home.id } })).reachedAt;
    const home = await ownRoute("https://203.0.113.10:8443", "lan", false);
    try {
      // A request while nothing is published leaves the port shut for a few seconds; publishing
      // opens it at once, or FamilyFi's own check on publish would be turned away.
      resetRouteCheckForTests();
      await get();
      await put({ mode: "named", endpointId: home.id });
      const published = await state();
      // Published is all FamilyFi knows: the shared label must not read "On".
      expect(published.reachability).toEqual({ reachedAt: null, checkedAt: null, result: null, message: null });
      expect(remoteStatus(published, undefined, ENGLISH).label).toBe("Published");

      // FamilyFi's own check from home comes in through the port too, and proves nothing about outside.
      await get({ "x-familyfi-route-check": "1" });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await reachedAt()).toBeNull();
      await get();
      await expect.poll(reachedAt).not.toBeNull();
      const first = await reachedAt();
      expect(remoteStatus(await state(), undefined, ENGLISH).label).toBe("Reached just now");
      // At most one write a minute, however busy the phone.
      await get();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await reachedAt()).toEqual(first);
      await noteRouteReached(home.id, Date.now() + 61_000);
      expect((await reachedAt())!.getTime()).toBeGreaterThan(first!.getTime());
      // Answers that land together write once: the first claims the minute before its write finishes.
      const burst = Date.now() + 200_000;
      await Promise.all([noteRouteReached(home.id, burst), noteRouteReached(home.id, burst + 1), noteRouteReached(home.id, burst + 2)]);
      expect((await reachedAt())!.getTime()).toBe(burst);

      // Publishing it again starts over: what was true before may not be now.
      await put({ mode: "off" });
      await put({ mode: "named", endpointId: home.id });
      expect((await state()).reachability).toMatchObject({ reachedAt: null });
      // The once-a-minute limit starts over with it, so the next phone is recorded straight away.
      await get();
      await expect.poll(reachedAt).not.toBeNull();
      // FamilyFi's own tunnel reports its own status instead.
      await put({ mode: "quick" });
      expect((await waitFor((t) => t.status === "running", "the quick tunnel")).reachability).toBeNull();
    } finally {
      if (savedPort === undefined) delete process.env.PORT;
      else process.env.PORT = savedPort;
      await new Promise((resolve) => gateway.server.close(resolve));
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it("switches from a route the household runs back to its domain without signing in again", async () => {
    await put({ mode: "named", hostname: "familyfi.example.com" });
    const domain = await waitFor((t) => t.status === "running", "the domain tunnel");
    const home = await ownRoute("https://192.168.1.10:8443");

    await put({ mode: "named", endpointId: home.id });
    // The domain stays set up while the household's own route is published.
    expect(await state()).toMatchObject({ endpointId: home.id, hostname: "familyfi.example.com" });
    const kept = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: domain.endpointId! } });
    expect(kept).toMatchObject({ kind: "domain", enabled: false });
    expect(kept.tunnelCredentialCiphertext).not.toBeNull();

    rmSync(log, { force: true });
    await put({ mode: "named" });
    expect(await waitFor((t) => t.status === "running", "the domain tunnel again")).toMatchObject({ endpointId: domain.endpointId, url: "https://familyfi.example.com" });
    expect(readFileSync(log, "utf8")).not.toContain("tunnel login");
    expect(await publishedIds()).toEqual([domain.endpointId]);
  });

  it("resumes at boot by the published route's kind", async () => {
    const home = await ownRoute("https://192.168.1.10:8443");
    await put({ mode: "named", endpointId: home.id });
    rmSync(log, { force: true });
    await resumeRemoteAccess();
    expect(cloudflaredRuns()).toBe("");

    await put({ mode: "quick" });
    const quick = await waitFor((t) => t.status === "running", "the quick tunnel");
    await put({ mode: "off" });
    // As if FamilyFi restarted with the quick tunnel's route still published.
    await prisma().household.update({ where: { id: "default" }, data: { remoteEndpointId: quick.endpointId } });
    await resumeRemoteAccess();
    expect(await waitFor((t) => t.status === "running", "the resumed quick tunnel")).toMatchObject({ mode: "quick", endpointId: quick.endpointId });
  });
  /** What of the tunnel's own state these tests hold still or hurry along. */
  const internals = () => (globalThis as { familyfiRemoteAccess?: { child: ChildProcess | null; restartTimer: NodeJS.Timeout | null; attempts: number } }).familyfiRemoteAccess!;

  it("starts no tunnel once it was turned off while the tunnel was being launched", async () => {
    const lock = prisma().reconciliationLock;
    const find = lock.findUnique.bind(lock);
    let reached!: () => void;
    let release!: () => void;
    const launching = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(lock, "findUnique").mockImplementationOnce(((args: Parameters<typeof find>[0]) => {
      reached();
      return gate.then(() => find(args));
    }) as unknown as typeof lock.findUnique);
    try {
      const starting = put({ mode: "quick" });
      await launching;
      await put({ mode: "off" });
      release();
      await starting;
    } finally {
      release();
      spy.mockRestore();
    }
    expect(internals().child).toBeNull();
    expect(cloudflaredRuns()).toBe("");
    await never((t) => t.status !== "off");
  });

  it("keeps one tunnel when it is chosen twice at once", async () => {
    await Promise.all([put({ mode: "quick" }), put({ mode: "quick" })]);
    await waitFor((t) => t.status === "running", "the quick tunnel");
    const pids = readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("pid: ")).map((line) => Number(line.slice(5)));
    const alive = () => pids.filter((pid) => { try { return process.kill(pid, 0); } catch { return false; } });
    await expect.poll(alive).toEqual([internals().child!.pid]);
  });

  it("retries a tunnel that could not be started at all, and one whose restart failed", async () => {
    const working = process.env.CLOUDFLARED_BIN!;
    await put({ mode: "quick" });
    await waitFor((t) => t.status === "running", "the quick tunnel");
    const child = internals().child!;
    child.emit("error", new Error("spawn EACCES"));
    child.kill();
    expect(await state()).toMatchObject({ status: "error", error: "The tunnel stopped. Retrying." });

    // The database is away when the retry comes, five seconds later.
    const away = vi.spyOn(prisma().reconciliationLock, "findUnique").mockRejectedValue(new Error("database away"));
    const retried = internals().restartTimer;
    try {
      await waitFor((t) => t.error === "database away", "the failed retry");
    } finally {
      away.mockRestore();
    }
    expect(process.env.CLOUDFLARED_BIN).toBe(working);
    expect(internals().restartTimer).not.toBe(retried);
  }, 20_000);

  it("says so when the domain published at boot has no tunnel key", async () => {
    const domain = await prisma().connectionEndpoint.create({ data: { url: "https://familyfi.example.com", kind: "domain", transport: "cloudflare", trustMode: "system", enabled: true } });
    await prisma().household.update({ where: { id: "default" }, data: { remoteEndpointId: domain.id } });
    await resumeRemoteAccess();
    expect(await state()).toMatchObject({ status: "error", error: "Cloudflare Automatic isn't set up. Sign in to Cloudflare again." });
    // Through the route, in German, which is still a draft and so offered outside production.
    vi.stubEnv("FAMILYFI_MODE", "test");
    const response = await getTunnelRoute(request("/api/v1/connection/tunnel", { auth, headers: { "accept-language": "de" } }));
    vi.unstubAllEnvs();
    expect(((await response.json()) as { tunnel: Tunnel }).tunnel.error).toBe("„Cloudflare automatisch“ ist nicht eingerichtet. Melde dich neu bei Cloudflare an.");
    expect(cloudflaredRuns()).toBe("");
  });

  it("says so when this server has no cloudflared", async () => {
    // The demo never finds one, whatever this machine has installed.
    vi.stubEnv("FAMILYFI_MODE", "demo");
    try {
      await setRemoteAccess({ mode: "quick" });
      expect(await inLanguage("en", remoteAccessState)).toMatchObject({ status: "unavailable", error: "cloudflared is not installed on this server.", cloudflared: null });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("restarts a tunnel that stops while it is still wanted", async () => {
    await put({ mode: "quick" });
    const first = await waitFor((t) => t.status === "running", "the quick tunnel");
    const pid = lastTunnelPid();
    process.kill(pid);

    const stopped = await waitFor((t) => t.status === "error", "the stopped tunnel");
    expect(stopped.error).toContain("stopped");
    // The route stays published: phones keep its address while the tunnel comes back.
    expect(stopped.endpointId).toBe(first.endpointId);
    // The restart its backoff schedules, run now rather than waited for.
    const restart = restartTunnelForTests();
    expect(restart).not.toBeNull();
    await restart;
    const back = await waitFor((t) => t.status === "running", "the restarted tunnel");
    expect(lastTunnelPid()).not.toBe(pid);
    expect(back).toMatchObject({ mode: "quick", endpointId: first.endpointId });
  });

  /** Starts a quick tunnel whose stand-in holds its address back, and returns its pid. */
  async function heldQuickTunnel(): Promise<number> {
    writeFileSync(path.join(dir, "quick-hold"), "");
    await put({ mode: "quick" });
    // "held: " is logged once its traps are set; a signal sent before then would end it silently.
    await waitFor(() => existsSync(log) && readFileSync(log, "utf8").includes("held: "), "the held quick tunnel");
    return lastTunnelPid();
  }

  /** Polls for a second, failing if the tunnel is ever reported in a way `bad` matches. */
  async function never(bad: (tunnel: Tunnel) => boolean) {
    for (let i = 0; i < 10; i++) {
      const current = await state();
      expect(bad(current), JSON.stringify(current)).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it("ignores what a stopped tunnel prints after it was replaced", async () => {
    await heldQuickTunnel();
    await put({ mode: "off" });
    // The stopped tunnel prints its address as it exits, after remote access was turned off.
    await waitFor(() => readFileSync(log, "utf8").includes("late: "), "the stopped tunnel's last words");
    await never((t) => t.url !== null || t.status !== "off");
    expect(await publishedIds()).toEqual([]);
  });

  it("reports running only once its route is published", async () => {
    const pid = await heldQuickTunnel();
    // As if boot resumed a domain while the quick tunnel was still coming up: the quick route is no longer wanted.
    const domain = await prisma().connectionEndpoint.create({ data: { url: "https://familyfi.example.com", kind: "domain", transport: "cloudflare", trustMode: "system", enabled: false } });
    await prisma().household.update({ where: { id: "default" }, data: { remoteEndpointId: domain.id } });
    await resumeRemoteAccess();

    process.kill(pid, "SIGUSR1");
    await waitFor((t) => t.url !== null, "the quick tunnel's address");
    await never((t) => t.status === "running");
    expect(await prisma().connectionEndpoint.count({ where: { kind: "quick" } })).toBe(0);
  });

  it("says why the route of a tunnel that came up could not be saved", async () => {
    const pid = await heldQuickTunnel();
    const spy = vi.spyOn(prisma(), "$transaction").mockRejectedValue(new Error("the database is read-only"));
    try {
      process.kill(pid, "SIGUSR1");
      const failed = await waitFor((t) => t.status === "error", "the failed save");
      expect(failed).toMatchObject({ error: "The tunnel is up, but its route could not be saved: the database is read-only", endpointId: null });
    } finally {
      spy.mockRestore();
    }
  });

  it("never reports running beside a route read before the tunnel went live", async () => {
    await heldQuickTunnel();
    const runtime = (globalThis as { familyfiRemoteAccess?: { status: string } }).familyfiRemoteAccess!;
    const pending = inLanguage("en", remoteAccessState);
    // The tunnel saves its route and goes live while the state is still reading the database.
    runtime.status = "running";
    expect(await pending).toMatchObject({ status: "starting", endpointId: null });
  });

  it("never reports running beside the route of a tunnel switched away during the read", async () => {
    await put({ mode: "quick" });
    await waitFor((t) => t.status === "running" && t.endpointId !== null, "the quick tunnel");
    const runtime = (globalThis as { familyfiRemoteAccess?: { switches: number } }).familyfiRemoteAccess!;
    const pending = inLanguage("en", remoteAccessState);
    // A whole switch, ending with another tunnel running, completes while the state is still reading the database.
    runtime.switches += 1;
    expect(await pending).toMatchObject({ status: "starting" });
  });

  it("leaves running before a switch unpublishes the tunnel's route", async () => {
    await put({ mode: "quick" });
    await waitFor((t) => t.status === "running" && t.endpointId !== null, "the quick tunnel");
    const runtime = (globalThis as { familyfiRemoteAccess?: { status: string } }).familyfiRemoteAccess!;
    // Each write the switch makes, including the one that unpublishes the quick route, notes the status it starts under.
    const db = prisma();
    const transaction = db.$transaction.bind(db);
    const statuses: string[] = [];
    const spy = vi.spyOn(db, "$transaction").mockImplementation(((...args: Parameters<typeof transaction>) => {
      statuses.push(runtime.status);
      return transaction(...args);
    }) as typeof transaction);
    try {
      await setRemoteAccess({ mode: "named", hostname: "familyfi.example.com" });
    } finally {
      spy.mockRestore();
    }
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses).not.toContain("running");
  });

  it("stops its tunnel when another FamilyFi process takes the lease", async () => {
    await put({ mode: "quick" });
    await waitFor((t) => t.status === "running", "the quick tunnel");
    await prisma().reconciliationLock.update({ where: { id: "tunnel" }, data: { owner: "some-other-process", expiresAt: new Date(Date.now() + 60_000) } });

    // The renewal the running tunnel keeps scheduled, run now rather than waited for: finding the lease taken stops this tunnel.
    const renewal = renewLeaseForTests();
    expect(renewal).not.toBeNull();
    await renewal;
    const lost = await state();
    expect(lost.status).toBe("error");
    expect(lost.error).toContain("Another FamilyFi process");
    expect(lost.url).toBeNull();

    // That process stops; this one is already set to try again, and takes over.
    await prisma().reconciliationLock.update({ where: { id: "tunnel" }, data: { expiresAt: new Date(0) } });
    const { _onTimeout: retry } = internals().restartTimer as unknown as { _onTimeout: () => void };
    clearTimeout(internals().restartTimer!);
    retry();
    await waitFor((t) => t.status === "running", "the tunnel again");
  }, 45_000);

  it("keeps trying when the tunnel can't be resumed at boot, and leaves a switch made meanwhile alone", async () => {
    await put({ mode: "quick" });
    const quick = await waitFor((t) => t.status === "running", "the quick tunnel");
    await put({ mode: "off" });
    await prisma().household.update({ where: { id: "default" }, data: { remoteEndpointId: quick.endpointId } });
    // Away for the first read, it is resumed again later.
    const unread = vi.spyOn(prisma().household, "findUnique").mockRejectedValueOnce(new Error("database away"));
    await expect(resumeRemoteAccess()).rejects.toThrow("database away");
    unread.mockRestore();
    expect(internals().restartTimer).not.toBeNull();
    clearTimeout(internals().restartTimer!);
    internals().restartTimer = null;

    const away = vi.spyOn(prisma().reconciliationLock, "findUnique").mockRejectedValue(new Error("database away"));
    await resumeRemoteAccess();
    away.mockRestore();
    expect(await state()).toMatchObject({ status: "error", error: "database away" });
    expect(internals().restartTimer).not.toBeNull();

    const resuming = resumeRemoteAccess();
    await Promise.all([resuming, put({ mode: "off" })]);
    await never((t) => t.status !== "off");
  });

  it("refuses a hostname another route already uses", async () => {
    const taken = await ownRoute("https://familyfi.example.com", "cloudflare", false);
    await put({ mode: "named", hostname: "familyfi.example.com" });
    const failed = await waitFor((t) => t.status === "error", "the refusal");
    expect(failed.error).toBe("Another route already uses https://familyfi.example.com. Remove it first, or choose another hostname.");
    expect(await prisma().connectionEndpoint.count({ where: { kind: "domain" } })).toBe(0);
    // The tunnel and record made for it are taken back out.
    expect(accountTunnels()).toEqual([]);
    expect(dnsCalls).toContain(`GET /zones/zone-1/dns_records?type=CNAME&content=${FIRST_TUNNEL}.cfargotunnel.com Bearer fake-zone-api-token`);
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: taken.id } })).toMatchObject({ kind: "own", url: "https://familyfi.example.com" });
  });

  /** The tunnels the stand-in cloudflared still has in the account, by id. */
  function accountTunnels(): string[] {
    const file = path.join(dir, "tunnels");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => line.split(" ")[0]) : [];
  }

  /** Puts a record in the stand-in zone, where the stand-in cloudflared's `route dns` also sees it. */
  function addRecord(record: DnsRecord) {
    records.push(record);
    mkdirSync(path.join(dir, "dns"), { recursive: true });
    writeFileSync(path.join(dir, "dns", record.name), "");
  }

  /** The CNAME `cloudflared tunnel route dns` would have made for a tunnel. */
  function tunnelRecord(id: string, name: string, tunnelId: string): DnsRecord {
    return { id, type: "CNAME", name, content: `${tunnelId}.cfargotunnel.com` };
  }

  async function connect(hostname: string, label = hostname) {
    await put({ mode: "named", hostname });
    return waitFor((t) => t.status === "running" && t.url === `https://${hostname}`, label, 150);
  }

  it("removes the old hostname's DNS record and tunnel once a new hostname is live", async () => {
    const first = await connect("familyfi.example.com");
    addRecord(tunnelRecord("old-record", "familyfi.example.com", FIRST_TUNNEL));

    const changed = await connect("home.example.com");
    // The domain route keeps its id, so phones follow it to the new hostname.
    expect(changed).toMatchObject({ endpointId: first.endpointId, hostname: "home.example.com", error: null });
    expect(records).toEqual([]);
    expect(accountTunnels()).toEqual([SECOND_TUNNEL]);
    const calls = readFileSync(log, "utf8");
    // Each setup names its own tunnel, and the old one goes by its recorded id, never by name.
    expect(calls).toMatch(/argv: tunnel --origincert \S+ create --credentials-file \S+ familyfi-\S+-[0-9a-f]{8}\n/);
    expect(calls).toMatch(new RegExp(`argv: tunnel --origincert \\S+ delete -f ${FIRST_TUNNEL}`));
    expect(calls).not.toMatch(/delete familyfi-/);
    // The calls carry the zone token from the sign-in certificate.
    expect(dnsCalls).toContain("DELETE /zones/zone-1/dns_records/old-record Bearer fake-zone-api-token");
  });

  it("leaves a record under the old hostname that points somewhere else", async () => {
    await connect("familyfi.example.com");
    const theirs = { id: "their-record", type: "CNAME", name: "familyfi.example.com", content: "someone-else.example.net" };
    addRecord(theirs);
    await connect("home.example.com");
    expect(records).toEqual([theirs]);
    expect(dnsCalls.some((call) => call.startsWith("DELETE"))).toBe(false);
  });

  it.each([500, 403])("still moves to the new hostname when Cloudflare answers %i, and says what is left", async (status) => {
    await connect("familyfi.example.com");
    addRecord(tunnelRecord("old-record", "familyfi.example.com", FIRST_TUNNEL));
    dnsFailure = status;

    const changed = await connect("home.example.com");
    expect(changed.error).toBe("The old DNS record for familyfi.example.com could not be removed; delete it in Cloudflare.");
    expect(records).toHaveLength(1);
    // The old tunnel goes even so: deleting it needs only cloudflared.
    expect(accountTunnels()).toEqual([SECOND_TUNNEL]);
  });

  it("says what is left when the sign-in certificate has no API token, or the old tunnel won't delete", async () => {
    await connect("familyfi.example.com");
    writeFileSync(path.join(dir, "legacy-cert"), "");
    writeFileSync(path.join(dir, "delete-fails"), "");
    const changed = await connect("home.example.com");
    expect(changed.error).toBe(
      `The old DNS record for familyfi.example.com could not be removed; delete it in Cloudflare. The old tunnel ${FIRST_TUNNEL} could not be removed; delete it in Cloudflare.`,
    );
    expect(dnsCalls).toEqual([]);
  });

  it("brings the old domain back when the new hostname can't be routed", async () => {
    const first = await connect("familyfi.example.com");
    addRecord(tunnelRecord("old-record", "familyfi.example.com", FIRST_TUNNEL));

    await put({ mode: "named", hostname: "taken.example.com" });
    const kept = await waitFor((t) => t.status === "running" && t.error !== null, "the old domain again", 150);
    expect(kept).toMatchObject({ url: "https://familyfi.example.com", hostname: "familyfi.example.com", endpointId: first.endpointId });
    expect(kept.error).toContain("taken.example.com already has a DNS record");
    expect(await publishedIds()).toEqual([first.endpointId]);
    // Its tunnel and record were never touched; only the new tunnel was taken out again.
    expect(accountTunnels()).toEqual([FIRST_TUNNEL]);
    expect(records).toHaveLength(1);
    expect(readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("cred-contents:")).at(-1)).toContain(FIRST_TUNNEL);
  });

  it.each([
    ["create the tunnel", "create-fails", "Cloudflare could not create the tunnel.", []],
    // The tunnel made for the hostname is taken back out.
    ["point the hostname at it", "route-fails", "Cloudflare could not point familyfi.example.com at the tunnel.", [FIRST_TUNNEL]],
  ])("says when Cloudflare could not %s, with its reason if it gave one", async (_what, file, sentence, made) => {
    for (const [printed, error] of [["2026-09-23T00:00:00Z ERR Quota exceeded\n", `${sentence} Quota exceeded`], ["", sentence]]) {
      writeFileSync(path.join(dir, file), printed);
      await put({ mode: "named", hostname: "familyfi.example.com" });
      expect(await waitFor((t) => t.status === "error", "the failed setup")).toMatchObject({ error, endpointId: null, hostname: null });
      expect(accountTunnels()).toEqual([]);
    }
    if (made.length) expect(readFileSync(log, "utf8")).toContain(`delete ${made[0]}`);
  });

  it("replaces its own leftover record when a forgotten hostname is connected again", async () => {
    await connect("familyfi.example.com");
    addRecord(tunnelRecord("old-record", "familyfi.example.com", FIRST_TUNNEL));
    await put({ mode: "off", forget: true });

    await connect("familyfi.example.com", "the same hostname again");
    expect(records).toEqual([]);
    // The forgotten tunnel was found by its name in the account and removed by id.
    expect(readFileSync(log, "utf8")).toMatch(/argv: tunnel --origincert \S+ list --name-prefix familyfi-\S+ --output json/);
    expect(accountTunnels()).toEqual([SECOND_TUNNEL]);
  });

  it("connects after Forget even when the account's tunnels can't be listed", async () => {
    await connect("familyfi.example.com");
    await put({ mode: "off", forget: true });
    writeFileSync(path.join(dir, "list-broken"), "");
    expect((await connect("home.example.com")).error).toBeNull();
    expect(accountTunnels()).toEqual([FIRST_TUNNEL, SECOND_TUNNEL]);
  });

  /** Replaces the domain route's tunnel credential with one FamilyFi can't use, as after a damaged backup. */
  async function unreadableCredential() {
    const sealed = encryptSecret("not a tunnel credential");
    await prisma().connectionEndpoint.updateMany({
      where: { kind: "domain" },
      data: { tunnelCredentialCiphertext: new Uint8Array(sealed.ciphertext), tunnelCredentialIv: new Uint8Array(sealed.iv), tunnelCredentialAuthTag: new Uint8Array(sealed.authTag) },
    });
  }

  it("reconnects the same hostname when the domain's credential can't be read, replacing its own record", async () => {
    await connect("familyfi.example.com");
    addRecord(tunnelRecord("our-record", "familyfi.example.com", FIRST_TUNNEL));
    await unreadableCredential();
    await put({ mode: "off" });

    const back = await connect("familyfi.example.com", "the same hostname again");
    expect(back.error).toBeNull();
    expect(records).toEqual([]);
    expect(accountTunnels()).toEqual([SECOND_TUNNEL]);
  });
});
