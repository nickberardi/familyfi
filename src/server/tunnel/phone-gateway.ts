import { createServer, request as forward, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { ASSISTANT_HEADER, HOME_HEADER, ROUTE_CHECK_HEADER, TUNNEL_HEADER } from "@/lib/constants";

/**
 * The only thing a tunnel ever points at. It listens on loopback, passes nothing but
 * `/api/v1/*` (and the MCP address's OAuth discovery documents) to the app, and forwards those calls as a phone would make them: no
 * cookies, so no browser session, and marked as coming through a tunnel so sign-in can
 * demand a paired phone. Pages, the admin sign-in form and the API reference stay on
 * the home network.
 *
 * The mark can only narrow what a request may do, so a LAN client that forges it
 * gains nothing.
 */

const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]);

/**
 * OAuth discovery for the MCP address (`/api/v1/mcp`), which an assistant reads from its own cloud
 * before it signs in: where RFC 9728 and RFC 8414 put it, outside `/api/v1/`. Metadata only.
 */
const OAUTH_DISCOVERY = new Set([
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/api/v1/mcp",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-authorization-server/api/v1/oauth",
]);

export function allowedThroughTunnel(url: string | undefined): boolean {
  if (!url) return false;
  const path = url.split("?")[0];
  // Reject dot segments, backslashes and encoded separators outright rather than trusting what
  // normalisation downstream does with them: Next.js reads a backslash as a slash.
  if (/(^|\/)\.\.?(\/|$)/.test(path) || path.includes("\\") || /%2e|%2f|%5c/i.test(path)) return false;
  return path.startsWith("/api/v1/") || OAUTH_DISCOVERY.has(path);
}

/**
 * An assistant address behind Cloudflare Access (src/server/mcp-cloudflare-access.ts) serves the MCP
 * address and nothing else: Cloudflare Access signs the assistant in there with Managed OAuth, so
 * FamilyFi's own OAuth discovery and sign-in, and every other route, would only compete with it. GET
 * passes too, for the 405 that tells an MCP client there is no stream to open.
 */
export function allowedAtAssistantAddress(method: string | undefined, url: string | undefined): boolean {
  return (method === "POST" || method === "GET") && (url ?? "").split("?")[0] === "/api/v1/mcp";
}

/**
 * An assistant address the household publishes itself (My domain on Pair Agent) serves the MCP address
 * and FamilyFi's own OAuth sign-in for it (`/api/v1/oauth/*` and the discovery documents), nothing else.
 */
export function allowedAtOwnAssistantAddress(url: string | undefined): boolean {
  if (!allowedThroughTunnel(url)) return false;
  const path = (url ?? "").split("?")[0];
  return path === "/api/v1/mcp" || path.startsWith("/api/v1/oauth/") || OAUTH_DISCOVERY.has(path);
}

/**
 * How the gateway let a request in: on the route devices use, at an assistant address the household
 * publishes (`assistant`), or at one behind Cloudflare Access (`accessAssistant`).
 */
export type Admission = "devices" | "assistant" | "accessAssistant";

/** Whether a request's Host is this assistant hostname, ignoring case and an explicit :443. */
export function atAssistantAddress(host: string | string[] | undefined, assistantHost: string | null | undefined): boolean {
  if (!assistantHost || typeof host !== "string") return false;
  return host.trim().toLowerCase().replace(/:443$/, "") === assistantHost.toLowerCase();
}

const EDGE_TOKEN_HEADERS = new Set(["cf-access-client-id", "cf-access-client-secret"]);

/** The headers the app sees for a tunnelled call. */
export function tunnelHeaders(incoming: IncomingHttpHeaders): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined || HOP_BY_HOP.has(name)) continue;
    if (name === "cookie" || name === TUNNEL_HEADER || name === ASSISTANT_HEADER || name === HOME_HEADER || name === ROUTE_CHECK_HEADER || name === "x-forwarded-for" || name === "x-real-ip") continue;
    // A Cloudflare Access service token is for Cloudflare alone; the app never needs it, so it can never log it.
    if (EDGE_TOKEN_HEADERS.has(name)) continue;
    headers[name] = value;
  }
  // Cloudflare overwrites CF-Connecting-IP with the real client; X-Forwarded-For only gets
  // appended to, so its first entry is whatever the client claimed. Rebuild it from
  // CF-Connecting-IP, which only Cloudflare vouches for; on a route the household runs anyone
  // can set it. The app believes it because the gateway connects over loopback, which is
  // harmless while sign-in is refused through a tunnel.
  const client = incoming["cf-connecting-ip"];
  if (typeof client === "string" && client) headers["x-forwarded-for"] = client;
  headers[TUNNEL_HEADER] = "tunnel";
  return headers;
}

/**
 * The headers the app sees for a device's call at the home port: a tunnelled call, from the device on
 * the home network that connected, whose address is the one X-Forwarded-For carries. Nothing a client
 * sends there says otherwise: CF-Connecting-IP means nothing on the home network.
 */
export function homeHeaders(incoming: IncomingHttpHeaders, peer: string | undefined): Record<string, string | string[]> {
  const headers = tunnelHeaders(incoming);
  delete headers["x-forwarded-for"];
  if (peer) {
    headers["x-forwarded-for"] = peer;
    headers[HOME_HEADER] = "1";
  }
  return headers;
}

/** The headers the app sees for a call at an assistant address behind Cloudflare Access: a tunnelled call, marked as such. */
export function assistantHeaders(incoming: IncomingHttpHeaders): Record<string, string | string[]> {
  const headers = tunnelHeaders(incoming);
  headers[ASSISTANT_HEADER] = "1";
  // The app reads where it was reached from Host; at the assistant address nothing else says otherwise.
  delete headers["x-forwarded-host"];
  return headers;
}

/**
 * The headers the app sees for a call at an assistant address the household publishes itself: a
 * tunnelled call, marked `own`, so the MCP address and its sign-in know it came in where assistants
 * should (src/server/assistant-access.ts). X-Forwarded-Host stays, for a reverse proxy's address.
 */
export function ownAssistantHeaders(incoming: IncomingHttpHeaders): Record<string, string | string[]> {
  const headers = tunnelHeaders(incoming);
  headers[ASSISTANT_HEADER] = "own";
  return headers;
}

/** What a browser sees at the bare tunnel address: an explanation instead of a bare 404. */
const ROOT_NOTE = [
  "This is a FamilyFi remote-access address.",
  "",
  "Open the FamilyFi app on a paired phone to use it. The FamilyFi web app is only",
  "available on your home network.",
  "",
].join("\n");

function refuse(res: ServerResponse) {
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code: "not_found", message: "Not available through remote access." } }));
}

/**
 * By default the gateway listens on a free loopback port for FamilyFi's own cloudflared.
 * `listen` is the remote-access port (FAMILYFI_REMOTE_ACCESS_PORT) for a route the household
 * runs: same rules, reachable from outside the container. `open` gates it: while it answers
 * nothing (false or null) the gateway closes every connection without a word, so nothing is learned
 * from it. `answered` is told each time the app answers a call that came in, with what `open`
 * admitted it on, as evidence that route works, for a device's call only. `admit` says, from what `open`
 * admitted and the request's headers, how it is let in (every request is a device's without it): at an
 * assistant address it reaches only the MCP address (and, at one the household publishes itself, its
 * OAuth sign-in), and behind Cloudflare Access it is marked with `ASSISTANT_HEADER`; null closes the
 * connection like a closed port. With `listen.tls` it serves HTTPS with that certificate: the home port.
 */
export function startPhoneGateway<Admitted = true>(
  upstreamPort: number,
  listen: { host: string; port: number; tls?: { cert: string; key: string } } = { host: "127.0.0.1", port: 0 },
  open?: () => Promise<Admitted | false | null>,
  answered?: (admitted: Admitted) => void,
  admit?: (admitted: Admitted, headers: IncomingHttpHeaders) => Admission | null,
): Promise<{ server: Server; port: number }> {
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const admitted = open ? await open().catch(() => false as const) : (true as Admitted);
    if (admitted === false || admitted === null) {
      req.socket.destroy();
      return;
    }
    const admission = admit ? admit(admitted, req.headers) : "devices";
    if (!admission) {
      req.socket.destroy();
      return;
    }
    const assistant = admission === "accessAssistant";
    if (assistant && !allowedAtAssistantAddress(req.method, req.url)) return refuse(res);
    if (admission === "assistant" && !allowedAtOwnAssistantAddress(req.url)) return refuse(res);
    if (admission === "devices" && req.url === "/" && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" });
      return res.end(req.method === "HEAD" ? undefined : ROOT_NOTE);
    }
    if (!allowedThroughTunnel(req.url)) return refuse(res);
    const upstream = forward(
      { host: "127.0.0.1", port: upstreamPort, method: req.method, path: req.url, headers: assistant
          ? assistantHeaders(req.headers)
          : admission === "assistant"
            ? ownAssistantHeaders(req.headers)
            : listen.tls
              ? homeHeaders(req.headers, req.socket.remoteAddress)
              : tunnelHeaders(req.headers),
      },
      (reply) => {
        const headers = { ...reply.headers };
        delete headers["set-cookie"];
        // FamilyFi checking its own route from home is not evidence a phone can reach it from outside,
        // and nor is an assistant at its own hostname.
        if (admission === "devices" && !req.headers[ROUTE_CHECK_HEADER]) answered?.(admitted);
        res.writeHead(reply.statusCode ?? 502, headers);
        // The app stopped partway: end the caller's connection too, so it isn't left waiting for the rest.
        reply.on("error", () => res.destroy());
        reply.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "unavailable", message: "FamilyFi is starting. Try again shortly." } }));
    });
    // The caller went away before its answer was finished: the app stops working on it.
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  };
  const server: Server = listen.tls ? createTlsServer({ cert: listen.tls.cert, key: listen.tls.key }, handle) : createServer(handle);
  server.on("upgrade", (_req, socket) => socket.destroy());
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listen.port, listen.host, () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}
