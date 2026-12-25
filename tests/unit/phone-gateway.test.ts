import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASSISTANT_HEADER, HOME_HEADER, TUNNEL_HEADER } from "@/lib/constants";
import { allowedAtAssistantAddress, allowedAtOwnAssistantAddress, allowedThroughTunnel, assistantHeaders, atAssistantAddress, homeHeaders, startPhoneGateway, tunnelHeaders } from "@/server/tunnel/phone-gateway";
import { loginUrl, parseTunnelCredential, quickTunnelUrl, tunnelError, tunnelRegistered, validHostname } from "@/server/tunnel/cloudflared";

describe("phone-only gateway rules", () => {
  it("passes the app's API and nothing else", () => {
    expect(allowedThroughTunnel("/api/v1/connection/identity")).toBe(true);
    expect(allowedThroughTunnel("/api/v1/groups?x=1")).toBe(true);
    // The MCP address's OAuth discovery, which an assistant reads before it signs in; nothing else under /.well-known.
    expect(allowedThroughTunnel("/.well-known/oauth-protected-resource/api/v1/mcp")).toBe(true);
    expect(allowedThroughTunnel("/.well-known/oauth-authorization-server/api/v1/oauth")).toBe(true);
    expect(allowedThroughTunnel("/.well-known/oauth-authorization-server")).toBe(true);
    expect(allowedThroughTunnel("/.well-known/openid-configuration")).toBe(false);
    expect(allowedThroughTunnel("/.well-known/oauth-protected-resource/agents.md")).toBe(false);
    for (const path of ["/", "/login", "/pair", "/reference", "/openapi", "/_next/static/x.js", "/api/v2/x", "/api/v1", undefined]) {
      expect(allowedThroughTunnel(path)).toBe(false);
    }
  });

  it("refuses dot segments and encoded separators instead of trusting later normalisation", () => {
    expect(allowedThroughTunnel("/api/v1/../../login")).toBe(false);
    expect(allowedThroughTunnel("/api/v1/%2e%2e/login")).toBe(false);
    expect(allowedThroughTunnel("/api/v1/x%2F..%2Fy")).toBe(false);
  });

  it("refuses a backslash anywhere in the path, which Next.js reads as a slash", () => {
    for (const path of ["/api/v1\\..\\..\\login", "/api/v1/x\\..\\..\\..\\login", "/api/v1/..\\..\\login", "/api/v1/groups\\x", "/api/v1/groups\\", "/api/v1/x%5C..%5Clogin"]) {
      expect(allowedThroughTunnel(path)).toBe(false);
    }
    expect(allowedThroughTunnel("/api/v1/groups?q=a\\b")).toBe(true);
  });

  it("at the home port, passes on the address that connected and nothing a client claims", () => {
    const headers = homeHeaders({ "x-forwarded-for": "203.0.113.9", "cf-connecting-ip": "203.0.113.9", [HOME_HEADER]: "1" }, "10.0.0.42");
    expect(headers["x-forwarded-for"]).toBe("10.0.0.42");
    expect(headers[HOME_HEADER]).toBe("1");
    expect(headers[TUNNEL_HEADER]).toBe("tunnel");
    // A client's own claim to be at home is dropped everywhere else.
    expect(tunnelHeaders({ [HOME_HEADER]: "1" })[HOME_HEADER]).toBeUndefined();
    expect(homeHeaders({ "cf-connecting-ip": "203.0.113.9" }, undefined)).not.toHaveProperty("x-forwarded-for");
  });

  it("drops cookies and client-claimed forwarding, keeps Cloudflare's client address, and marks the call", () => {
    const headers = tunnelHeaders({
      cookie: "familyfi_session=abc",
      authorization: "Bearer t",
      "x-forwarded-for": "6.6.6.6",
      "x-real-ip": "6.6.6.6",
      [TUNNEL_HEADER]: "lan",
      "cf-connecting-ip": "203.0.113.9",
      connection: "keep-alive",
    });
    expect(headers.cookie).toBeUndefined();
    expect(headers.connection).toBeUndefined();
    expect(headers["x-real-ip"]).toBeUndefined();
    expect(headers["x-forwarded-for"]).toBe("203.0.113.9");
    expect(headers.authorization).toBe("Bearer t");
    expect(headers[TUNNEL_HEADER]).toBe("tunnel");
  });

  it("keeps a Cloudflare Access service token away from the app", () => {
    const headers = tunnelHeaders({
      "cf-access-client-id": "abc.access",
      "cf-access-client-secret": "shh",
      authorization: "Bearer t",
    });
    expect(headers["cf-access-client-id"]).toBeUndefined();
    expect(headers["cf-access-client-secret"]).toBeUndefined();
    expect(headers.authorization).toBe("Bearer t");
  });

  it("passes Cloudflare Access's JWT, and lets no caller claim the assistant address", () => {
    const headers = tunnelHeaders({ "cf-access-jwt-assertion": "a.b.c", [ASSISTANT_HEADER]: "1" });
    expect(headers["cf-access-jwt-assertion"]).toBe("a.b.c");
    expect(headers[ASSISTANT_HEADER]).toBeUndefined();
    const marked = assistantHeaders({ "cf-access-jwt-assertion": "a.b.c", "x-forwarded-host": "home.example.net" });
    expect(marked).toMatchObject({ [ASSISTANT_HEADER]: "1", [TUNNEL_HEADER]: "tunnel", "cf-access-jwt-assertion": "a.b.c" });
    expect(marked["x-forwarded-host"]).toBeUndefined();
  });

  it("serves only the MCP address at an assistant address", () => {
    expect(allowedAtAssistantAddress("POST", "/api/v1/mcp")).toBe(true);
    // GET reaches the app's 405, which tells an MCP client there is no stream.
    expect(allowedAtAssistantAddress("GET", "/api/v1/mcp")).toBe(true);
    expect(allowedAtAssistantAddress("DELETE", "/api/v1/mcp")).toBe(false);
    expect(allowedAtAssistantAddress("POST", "/api/v1/oauth/token")).toBe(false);
    expect(allowedAtAssistantAddress("GET", "/.well-known/oauth-protected-resource/api/v1/mcp")).toBe(false);
    expect(allowedAtAssistantAddress("POST", "/api/v1/paired/invites/x/claim")).toBe(false);
    expect(atAssistantAddress("MCP.example.com:443", "mcp.example.com")).toBe(true);
    expect(atAssistantAddress("home.example.com", "mcp.example.com")).toBe(false);
    expect(atAssistantAddress("mcp.example.com", null)).toBe(false);
  });

  it("serves the MCP address and its OAuth sign-in at an assistant address the household publishes", () => {
    expect(allowedAtOwnAssistantAddress("/api/v1/mcp")).toBe(true);
    expect(allowedAtOwnAssistantAddress("/api/v1/oauth/authorize?client_id=x")).toBe(true);
    expect(allowedAtOwnAssistantAddress("/api/v1/oauth/token")).toBe(true);
    expect(allowedAtOwnAssistantAddress("/.well-known/oauth-authorization-server/api/v1/oauth")).toBe(true);
    expect(allowedAtOwnAssistantAddress("/api/v1/groups")).toBe(false);
    expect(allowedAtOwnAssistantAddress("/api/v1/paired/invites/x/claim")).toBe(false);
    expect(allowedAtOwnAssistantAddress("/api/v1/oauth/../groups")).toBe(false);
    expect(allowedAtOwnAssistantAddress("/")).toBe(false);
  });
});

describe("phone-only gateway", () => {
  let app: Server;
  let gateway: Server;
  let port: number;
  const seen: { url?: string; headers: Record<string, unknown> }[] = [];

  beforeAll(async () => {
    app = createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      res.setHeader("set-cookie", "familyfi_session=leak");
      res.end("ok");
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const started = await startPhoneGateway((app.address() as AddressInfo).port);
    gateway = started.server;
    port = started.port;
  });

  afterAll(async () => {
    await new Promise((resolve) => gateway.close(resolve));
    await new Promise((resolve) => app.close(resolve));
  });

  function get(path: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; body: string; setCookie: unknown }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, setCookie: res.headers["set-cookie"] }));
      });
      req.on("error", reject);
      req.end();
    });
  }

  it("listens on loopback only", () => {
    expect((gateway.address() as AddressInfo).address).toBe("127.0.0.1");
  });

  it("forwards an API call marked as tunnelled, without the cookie either way", async () => {
    const result = await get("/api/v1/connection/identity", { cookie: "familyfi_session=abc" });
    expect(result).toMatchObject({ status: 200, body: "ok", setCookie: undefined });
    const last = seen.at(-1)!;
    expect(last.url).toBe("/api/v1/connection/identity");
    expect(last.headers.cookie).toBeUndefined();
    expect(last.headers[TUNNEL_HEADER]).toBe("tunnel");
  });

  it("explains itself at the bare address without reaching the app", async () => {
    const before = seen.length;
    const root = await get("/");
    expect(root.status).toBe(200);
    expect(root.body).toContain("FamilyFi remote-access address");
    expect(seen.length).toBe(before);
  });

  it("never reaches the app for a page", async () => {
    const before = seen.length;
    expect((await get("/login")).status).toBe(404);
    expect(seen.length).toBe(before);
  });

  it("never reaches the app for a path with a backslash", async () => {
    const before = seen.length;
    expect((await get("/api/v1/x\\..\\..\\..\\login")).status).toBe(404);
    expect(seen.length).toBe(before);
  });
});

describe("an answer cut short at the gateway", () => {
  it("says FamilyFi is starting while the app isn't listening yet", async () => {
    const app = createServer();
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const { port } = app.address() as AddressInfo;
    await new Promise((resolve) => app.close(resolve));
    const gateway = await startPhoneGateway(port);
    try {
      const answer = await fetch(`http://127.0.0.1:${gateway.port}/api/v1/groups`);
      expect(answer.status).toBe(502);
      expect(await answer.json()).toMatchObject({ error: { code: "unavailable" } });
    } finally {
      gateway.server.closeAllConnections();
      await new Promise((resolve) => gateway.server.close(resolve));
    }
  });

  /** An app that starts an answer and never finishes it, behind a gateway. */
  async function unfinished() {
    let answering!: (res: ServerResponse) => void;
    const answer = new Promise<ServerResponse>((resolve) => (answering = resolve));
    const app = createServer((_req, res) => {
      res.write("partial");
      answering(res);
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const gateway = await startPhoneGateway((app.address() as AddressInfo).port);
    const caller = request({ host: "127.0.0.1", port: gateway.port, path: "/api/v1/groups" });
    const received = new Promise<IncomingMessage>((resolve) => caller.on("response", resolve));
    caller.end();
    const stop = async () => {
      caller.destroy();
      app.closeAllConnections();
      gateway.server.closeAllConnections();
      await Promise.all([new Promise((resolve) => app.close(resolve)), new Promise((resolve) => gateway.server.close(resolve))]);
    };
    return { answer: await answer, caller, received: await received, stop };
  }

  it("stops the app's work when the caller goes away", async () => {
    const { answer, caller, received, stop } = await unfinished();
    try {
      received.on("error", () => undefined);
      caller.on("error", () => undefined);
      const closed = new Promise<string>((resolve) => answer.on("close", () => resolve("closed")));
      caller.destroy();
      expect(await Promise.race([closed, wait(2_000)])).toBe("closed");
    } finally {
      await stop();
    }
  });

  it("ends the caller's connection when the app stops partway, adding nothing to the answer", async () => {
    const { answer, received, stop } = await unfinished();
    try {
      let body = "";
      received.on("data", (chunk) => (body += chunk));
      const failed = new Promise<string>((resolve) => received.on("error", () => resolve("cut short")));
      answer.destroy();
      expect(await Promise.race([failed, wait(2_000)])).toBe("cut short");
      expect(body).toBe("partial");
    } finally {
      await stop();
    }
  });

  const wait = (ms: number) => new Promise<string>((resolve) => setTimeout(() => resolve("still open"), ms));
});

describe("cloudflared log parsing", () => {
  it("finds the quick tunnel address in cloudflared's banner", () => {
    const banner = [
      "2026-09-23T18:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...",
      "2026-09-23T18:00:01Z INF +--------------------------------------------------------------------------------------------+",
      "2026-09-23T18:00:01Z INF |  https://quiet-river-demo-harbor.trycloudflare.com                                          |",
    ].join("\n");
    expect(quickTunnelUrl(banner)).toBe("https://quiet-river-demo-harbor.trycloudflare.com");
    expect(quickTunnelUrl("2026-09-23T18:00:00Z INF Starting tunnel")).toBeNull();
  });

  it("surfaces the first error line", () => {
    expect(tunnelError("2026-09-23T18:00:00Z ERR failed to request quick Tunnel: 429 Too Many Requests\n")).toBe(
      "failed to request quick Tunnel: 429 Too Many Requests",
    );
    expect(tunnelError("2026-09-23T18:00:00Z INF fine")).toBeNull();
  });
});

describe("named tunnel helpers", () => {
  it("finds the Cloudflare authorization link", () => {
    const prompt = "Please open the following URL and log in with your Cloudflare account:\n\nhttps://dash.cloudflare.com/argotunnel?aud=&callback=https%3A%2F%2Flogin.cloudflareaccess.org%2Fabc\n\nLeave cloudflared running";
    expect(loginUrl(prompt)).toBe("https://dash.cloudflare.com/argotunnel?aud=&callback=https%3A%2F%2Flogin.cloudflareaccess.org%2Fabc");
    expect(loginUrl("nothing here")).toBeNull();
  });

  it("knows when a named tunnel is serving", () => {
    expect(tunnelRegistered("2026-09-23T00:00:00Z INF Registered tunnel connection connIndex=0 ip=198.41.200.1")).toBe(true);
    expect(tunnelRegistered("2026-09-23T00:00:00Z INF Starting tunnel")).toBe(false);
  });

  it("accepts hostnames on a real domain only", () => {
    for (const ok of ["familyfi.example.com", "home.berardi.family", "a-b.c.example.co.uk"]) expect(validHostname(ok)).toBe(true);
    for (const bad of ["localhost", "example", "x.trycloudflare.com", "id.cfargotunnel.com", "Upper.Example.com", "-x.example.com", "a b.example.com"]) {
      expect(validHostname(bad)).toBe(false);
    }
  });

  it("keeps exactly the tunnel-scoped credential fields", () => {
    const credential = parseTunnelCredential('{"AccountTag":"a","TunnelSecret":"s","TunnelID":"t","Extra":"x"}');
    expect(credential).toEqual({ AccountTag: "a", TunnelSecret: "s", TunnelID: "t" });
    expect(() => parseTunnelCredential('{"AccountTag":"a"}')).toThrow();
  });
});

describe("the remote access port", () => {
  it("closes every connection without a word until a household route is published, then forwards", async () => {
    const app = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    let open = false;
    const started = await startPhoneGateway((app.address() as AddressInfo).port, { host: "127.0.0.1", port: 0 }, async () => open);
    const get = () =>
      new Promise<{ status: number; body: string } | "closed">((resolve) => {
        const req = request({ host: "127.0.0.1", port: started.port, path: "/api/v1/connection/identity" }, (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.on("error", () => resolve("closed"));
        req.end();
      });
    try {
      expect(await get()).toBe("closed");
      open = true;
      expect(await get()).toEqual({ status: 200, body: "ok" });
    } finally {
      await new Promise((resolve) => started.server.close(resolve));
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it("reaches the app only for the MCP address at an assistant address behind Cloudflare Access, marked", async () => {
    const seen: { url?: string; headers: Record<string, unknown> }[] = [];
    const app = createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      res.end("ok");
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const route = { id: "route-a", assistantHost: "mcp.example.com" };
    const credited: string[] = [];
    const started = await startPhoneGateway((app.address() as AddressInfo).port, { host: "127.0.0.1", port: 0 }, async () => route, (admitted) => credited.push(admitted.id), (admitted, headers) =>
      atAssistantAddress(headers.host, admitted.assistantHost) ? "accessAssistant" : "devices",
    );
    const send = (method: string, path: string, host: string) =>
      new Promise<number>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port: started.port, method, path, headers: { host, [ASSISTANT_HEADER]: "1" } }, (res) => {
          res.resume().on("end", () => resolve(res.statusCode ?? 0));
        });
        req.on("error", reject);
        req.end();
      });
    try {
      expect(await send("GET", "/.well-known/oauth-protected-resource/api/v1/mcp", "mcp.example.com")).toBe(404);
      expect(await send("GET", "/api/v1/oauth/authorize", "mcp.example.com")).toBe(404);
      expect(await send("GET", "/api/v1/groups", "mcp.example.com")).toBe(404);
      expect(await send("GET", "/", "mcp.example.com")).toBe(404);
      expect(seen).toEqual([]);
      expect(await send("POST", "/api/v1/mcp", "mcp.example.com")).toBe(200);
      expect(await send("GET", "/api/v1/mcp", "mcp.example.com")).toBe(200);
      expect(seen.at(-1)!.headers[ASSISTANT_HEADER]).toBe("1");
      // An assistant at its own hostname is no evidence the phones' route works.
      expect(credited).toEqual([]);
      // The phones' hostname is unchanged, and a caller there cannot claim the mark.
      expect(await send("GET", "/api/v1/groups", "home.example.com")).toBe(200);
      expect(seen.at(-1)!.headers[ASSISTANT_HEADER]).toBeUndefined();
      expect(credited).toEqual(["route-a"]);
      expect(await send("GET", "/.well-known/oauth-protected-resource/api/v1/mcp", "home.example.com")).toBe(200);
    } finally {
      await new Promise((resolve) => started.server.close(resolve));
      await new Promise((resolve) => app.close(resolve));
    }
  });

  it("credits each answer to the route its request was let in on, even if another is published by then", async () => {
    let published = "route-a";
    const app = createServer((_req, res) => {
      published = "route-b";
      res.end("ok");
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    const credited: string[] = [];
    const started = await startPhoneGateway((app.address() as AddressInfo).port, { host: "127.0.0.1", port: 0 }, async () => published, (route) => credited.push(route));
    try {
      await new Promise<void>((resolve) => request({ host: "127.0.0.1", port: started.port, path: "/api/v1/connection/identity" }, (res) => res.resume().on("end", resolve)).end());
      expect(credited).toEqual(["route-a"]);
    } finally {
      await new Promise((resolve) => started.server.close(resolve));
      await new Promise((resolve) => app.close(resolve));
    }
  });
});
