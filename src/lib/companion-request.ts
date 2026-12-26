import type { Words } from "@/i18n/words";
import { apiErrorOf, TransportError, type ApiRequest } from "./api-client";
import { candidateRoutes, edgeHeaders, isEdgeUnavailable, type EndpointCredential } from "./companion-trust";
import type { ConnectionRoute } from "./types";

/**
 * One HTTPS exchange with a household route, as a companion's transport performs it (the Expo
 * app's native `familyfi-transport` module): a pinned route trusts only a leaf certificate whose SPKI
 * SHA-256 equals the pin; a system route uses the platform's trust. Redirects are returned, never followed, so a Cloudflare
 * Access sign-in redirect reads as the route being unavailable. It rejects with a TransportError
 * when there was no response: unreachable, timed out, or a certificate that did not match.
 */
export type TransportRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  trustMode: "system" | "pinned";
  /** The route's pin, for a pinned route. A pinned route with none fails closed. */
  pin: string | null;
  timeoutMs: number;
  /**
   * How long to wait for the connection itself (TCP and TLS), when shorter than `timeoutMs`. Set only
   * for a request that can move to another route, so giving up early never leaves a write's fate unknown.
   */
  connectTimeoutMs?: number;
};

export type TransportResponse = { status: number; headers: Record<string, string>; body: string };

export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

/**
 * Wraps a native transport so every failure without a response is a TransportError. `words` is asked at
 * each failure, since an app makes its transport before it knows its language.
 */
export function asTransport(send: (request: TransportRequest) => Promise<TransportResponse>, words: () => Words): Transport {
  return async (request) => {
    if (request.trustMode === "pinned" && !request.pin)
      throw new TransportError(new Error("A pinned route has no pin."), words()); // not shown: the cause, for a log
    try {
      return await send(request);
    } catch (error) {
      throw error instanceof TransportError ? error : new TransportError(error, words());
    }
  };
}

/**
 * A companion's `/api/v1` requests over its trusted routes: the route order and Access rules of
 * `companion-trust.ts` over the phone's transport. Each request starts at the route that last
 * answered, then the rest in manifest order; on Wi-Fi a read tries the home-network routes first now
 * and then (`LAN_RETRY_MS`). A read (or a sign-in,
 * sign-out or session refresh, which change nothing in the household) that finds a route unreachable,
 * or behind a Cloudflare Access wall, moves to the next route; a household write never does, since it
 * may have landed, except on a connection made for a device revoking itself (`failover`). A refresh that landed unanswered may be sent again: the server honours the token it
 * just replaced until the device uses the pair that replaced it. Older servers honoured it only
 * once, within `REFRESH_REUSE_GRACE_MS`, so a refresh still gives up on a route well within that
 * grace, leaving the next route time to use it.
 */

const TIMEOUT_MS = 15_000;
const REFRESH_PATH = "/api/v1/auth/refresh";
/**
 * Two routes' attempts fit within the server's grace for the token a refresh just replaced
 * (`REFRESH_REUSE_GRACE_MS`, 10 s, in the server's constants, which a companion does not import;
 * the companion request tests hold the two together).
 */
const REFRESH_TIMEOUT_MS = 5_000;
/**
 * A home-network route gets this long to connect when another route could answer instead. Away from
 * home its address reaches nothing, and a phone otherwise waits out the whole `TIMEOUT_MS` there
 * before moving on; at home the connection is made well within it.
 */
export const LAN_CONNECT_TIMEOUT_MS = 3_000;
/**
 * On Wi-Fi, while another route is the one that answers, a read tries the home-network routes first
 * once in this long: a phone that first reached home over Cloudflare (paired before In-home access, say)
 * otherwise keeps using it at home, and FamilyFi never sees which device on the network it is
 * (`src/server/paired-network.ts`). Away from home that costs one `LAN_CONNECT_TIMEOUT_MS` at most.
 */
export const LAN_RETRY_MS = 15 * 60 * 1000;
/** When each Wi-Fi network last tried its home-network routes first, by network and routes. */
const lanTried = new Map<string, number>();
const SAFE_METHODS = new Set(["GET", "HEAD"]);
/** Writes that change nothing in the household, so any route may take them. */
const FAILOVER_WRITES = new Set(["/api/v1/auth/login", "/api/v1/auth/logout", REFRESH_PATH]);

/**
 * The network a device is on, as its platform reports it: `wifi` (or wired), `cellular`, or `other`
 * when it can't tell. `key` names the network more closely where the platform can (a Wi-Fi subnet),
 * so a route remembered at home is not the one tried first at a café.
 */
export type DeviceNetwork = { kind: "wifi" | "cellular" | "other"; key?: string };

/** Where a remembered route is kept for a network: its own key, else its kind. */
export function networkKey(network: DeviceNetwork): string {
  return network.key ? `${network.kind}:${network.key}` : network.kind;
}

/**
 * The order a request tries routes in: the enabled routes in manifest order, but on cellular a
 * home-network (`lan`) route last, since it answers there only over a VPN; then the route that last
 * answered on this network first, whatever its kind, so a phone that reached home over a VPN keeps
 * doing so. With `lanFirst`, the home-network routes go before even that one (`LAN_RETRY_MS`).
 */
export function orderRoutes(
  routes: ConnectionRoute[],
  activeId: string | null,
  network: DeviceNetwork | null,
  lanFirst = false,
): ConnectionRoute[] {
  const candidates = candidateRoutes(routes);
  const byNetwork =
    network?.kind === "cellular"
      ? [...candidates.filter((route) => route.transport !== "lan"), ...candidates.filter((route) => route.transport === "lan")]
      : candidates;
  const byActive = [...byNetwork.filter((route) => route.id === activeId), ...byNetwork.filter((route) => route.id !== activeId)];
  return lanFirst ? [...byActive.filter((route) => route.transport === "lan"), ...byActive.filter((route) => route.transport !== "lan")] : byActive;
}

/**
 * Whether this request tries the home-network routes first: a read on Wi-Fi, while a route that is
 * not one answers there, at most once per `LAN_RETRY_MS` for that network. Notes the try.
 */
function tryLanFirst(routes: ConnectionRoute[], activeId: string | null, network: DeviceNetwork | null, now: number): boolean {
  if (network?.kind !== "wifi") return false;
  const candidates = candidateRoutes(routes);
  const active = candidates.find((route) => route.id === activeId);
  const lan = candidates.filter((route) => route.transport === "lan");
  if (!active || active.transport === "lan" || !lan.length) return false;
  const key = `${networkKey(network)}|${lan.map((route) => route.id).join(",")}`;
  const last = lanTried.get(key);
  if (last !== undefined && now - last < LAN_RETRY_MS) return false;
  lanTried.set(key, now);
  return true;
}

/** Forgets when each network last tried its home-network routes first. For tests. */
export function forgetLanTries(): void {
  lanTried.clear();
}

export type CompanionConnection = {
  /** The trusted routes, from the last verified manifest (or a pairing code's stand-in). */
  routes: () => ConnectionRoute[];
  edgeCredentials: () => EndpointCredential[];
  /** The bearer token, once signed in. */
  token?: () => string | null;
  /** The route that last answered, where each request starts. */
  activeRouteId?: () => string | null;
  /**
   * Told which route answered, and the network the request was ordered for, so the Connection screen
   * can show it and the next request on that network starts there.
   */
  onRoute?: (route: ConnectionRoute, network: DeviceNetwork | null) => void;
  /** The network the device is on now, which orders the routes (`orderRoutes`); unknown when absent. */
  network?: () => DeviceNetwork | null;
  /**
   * Every request may move to the next route, writes too. Only for a write that ends the same however
   * often it lands: a device revoking itself, whose second arrival finds it already revoked.
   */
  failover?: boolean;
  /**
   * Who and where the reads are for: the household, the paired device and the signed-in account or
   * person. While it names someone, a GET keeps its last answer's ETag and body, asks again with
   * `If-None-Match`, and a 304 returns the kept body (the same object). A change of scope, or none,
   * drops what was kept.
   */
  cacheScope?: () => string | null;
  /**
   * Called once when a request that may move between routes found none that answered: looks the
   * household up (`lookupRoutes`) and says whether `routes` now holds newer ones, which the request
   * then tries once.
   */
  lookUp?: () => Promise<boolean>;
  /** The time now, in milliseconds; `Date.now` when absent. */
  now?: () => number;
  /**
   * The language on screen, asked as a request is sent and as it fails: what FamilyFi answers in
   * (`Accept-Language`), and what a request says itself when there is no answer.
   */
  words: () => Words;
};

export function createCompanionRequest(transport: Transport, connection: CompanionConnection): ApiRequest {
  const { words } = connection;
  /** The last tagged answer to each GET path, for `cacheScope` while it stays the same. */
  let kept = new Map<string, { etag: string; body: unknown }>();
  let keptScope: string | null = null;
  return async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    // Only the household API: never another host, never another path.
    if (!path.startsWith("/api/v1/")) throw new Error(`Not an /api/v1 path: ${path}`);
    const method = (init.method ?? "GET").toUpperCase();
    const scope = method === "GET" ? (connection.cacheScope?.() ?? null) : null;
    if (method === "GET" && scope !== keptScope) {
      kept = new Map();
      keptScope = scope;
    }
    const cache = scope === null ? null : kept;
    const retryable = connection.failover === true || SAFE_METHODS.has(method) || FAILOVER_WRITES.has(path);
    const token = connection.token?.() ?? null;
    let lastFailure: unknown = new Error("FamilyFi has no route to try."); // not shown: the cause, for a log

    // Read once: a request that outlasts a change of network still reports the network it was ordered for.
    const network = connection.network?.() ?? null;
    const attempt = async (): Promise<{ body: T } | null> => {
      const routes = connection.routes();
      const activeId = connection.activeRouteId?.() ?? null;
      // Only a read: a refresh must reach a route within the server's grace, and a device revoking itself starts where it last answered.
      const lanFirst = SAFE_METHODS.has(method) && tryLanFirst(routes, activeId, network, (connection.now ?? Date.now)());
      const ordered = orderRoutes(routes, activeId, network, lanFirst);
      for (const [index, route] of ordered.entries()) {
        const headers: Record<string, string> = {
          Accept: "application/json",
          // Never the phone's own list: a phone in a language FamilyFi has no text in shows English.
          "Accept-Language": words().locale,
          ...edgeHeaders(route, connection.edgeCredentials()),
        };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (init.body !== undefined) headers["Content-Type"] = "application/json";
        const held = cache?.get(path);
        if (held) headers["If-None-Match"] = held.etag;
        let response;
        try {
          response = await transport({
            url: `${route.url}${path}`,
            method,
            headers,
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
            trustMode: route.trustMode,
            pin: route.trustMode === "pinned" ? route.spkiSha256 : null,
            timeoutMs: path === REFRESH_PATH ? REFRESH_TIMEOUT_MS : TIMEOUT_MS,
            // Only where a next route could answer: a lone home route keeps the whole timeout.
            ...(retryable && route.transport === "lan" && index < ordered.length - 1 ? { connectTimeoutMs: LAN_CONNECT_TIMEOUT_MS } : {}),
          });
        } catch (error) {
          lastFailure = error;
          if (retryable) continue;
          throw error instanceof TransportError ? error : new TransportError(error, words());
        }

        let body: unknown = null;
        try {
          body = response.body ? JSON.parse(response.body) : null;
        } catch {
          body = response.body;
        }
        if (isEdgeUnavailable({ status: response.status, location: header(response.headers, "location"), body })) {
          lastFailure = new Error("Something in front of FamilyFi turned this route away."); // not shown: the cause, for a log
          if (retryable) continue;
          throw new TransportError(lastFailure, words());
        }
        connection.onRoute?.(route, network);
        if (response.status === 304 && held) return { body: held.body as T };
        if (response.status < 200 || response.status >= 300) {
          throw apiErrorOf(body, response.status, words());
        }
        if (cache) {
          const etag = header(response.headers, "etag");
          if (etag) cache.set(path, { etag, body });
          else cache.delete(path);
        }
        return { body: body as T };
      }
      return null;
    };

    const answered = await attempt();
    if (answered) return answered.body;
    // No route answered. The household may have moved: look it up, and try its new routes once.
    // Never for a refresh: one that reached FamilyFi but lost its answer must be retried within
    // seconds, or its refresh token reads as reused (REFRESH_REUSE_GRACE_MS). The next request looks up.
    if (retryable && path !== REFRESH_PATH && connection.lookUp && (await connection.lookUp().catch(() => false))) {
      const again = await attempt();
      if (again) return again.body;
    }
    throw lastFailure instanceof TransportError ? lastFailure : new TransportError(lastFailure, words());
  };
}

function header(headers: Record<string, string>, name: string): string | null {
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
  return key ? headers[key]! : null;
}
