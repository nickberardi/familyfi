import { request } from "node:http";
import { isIP } from "node:net";
import { connect, type TLSSocket } from "node:tls";
import { say, saveMessage, type Message } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import { ROUTE_CHECK_HEADER } from "@/lib/constants";
import { ConnectionTrustMode, RouteCheckResult, type ConnectionEndpoint } from "@prisma/client";
import { ensureConnectionIdentity, httpsOrigin } from "../connection";
import { prisma } from "../db";
import { storedServiceToken } from "../edge-auth";
import { MessageError, savedText } from "../message-error";
import { spkiSha256 } from "../spki";

/** What Pair Device knows about whether a route the household runs works. */
export type RouteReachability = {
  /** The last request that came in through the route. */
  reachedAt: string | null;
  /** FamilyFi's own last check of the route, from home. */
  checkedAt: string | null;
  result: "reached" | "failed" | null;
  message: string | null;
};

type CheckedRoute = Pick<ConnectionEndpoint, "url" | "trustMode" | "spkiSha256"> & Parameters<typeof storedServiceToken>[0];

type Evidence = Pick<ConnectionEndpoint, "reachedAt" | "checkedAt" | "checkResult" | "checkMessage">;

export function reachabilityOf(route: Evidence, words: Words): RouteReachability {
  return {
    reachedAt: route.reachedAt?.toISOString() ?? null,
    checkedAt: route.checkedAt?.toISOString() ?? null,
    result: route.checkResult,
    message: savedText(route.checkMessage, words),
  };
}

/** Clears a route's evidence, for when it is published again or changed: what was true before may not be now. */
export const NO_EVIDENCE = { reachedAt: null, checkedAt: null, checkResult: null, checkMessage: null } as const;

class Unreached extends MessageError {}

/** Why a connection failed, as Pair Device says it. */
function connectionError(error: NodeJS.ErrnoException, address: string, host: string): Message | string {
  if (error instanceof Unreached) return error.text;
  if (error.code === "ENOTFOUND" || error.code === "EAI_AGAIN") return say("errors.pinNotResolved", { host }); // not shown: a code or name to match
  if (error.code === "ECONNREFUSED") return say("errors.routeCheckRefused", { address }); // not shown: a code or name to match
  if (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS/.test(error.code ?? "")) return say("errors.routeCheckUntrusted", { address, code: error.code! });
  return say("errors.routeCheckUnreached", { address, reason: error.code ?? error.message });
}

/**
 * The TLS connection a phone would make: the system's certificate check, or for a pinned route its
 * key alone, as phones trust it, whatever the chain. Nothing is sent until the route is trusted.
 */
function trustedSocket(url: URL, pinned: string | null, ca: string | undefined, timeoutMs: number): Promise<TLSSocket> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port: Number(url.port || 443), servername: isIP(host) ? undefined : host, ca, rejectUnauthorized: !pinned, ALPNProtocols: ["http/1.1"] });
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(timeoutMs, () => fail(new Unreached(say("errors.pinNoAnswer", { host: url.host, count: timeoutMs / 1000 }))));
    socket.once("error", fail);
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerX509Certificate();
      if (pinned && (!certificate || spkiSha256(certificate) !== pinned)) return fail(new Unreached(say("errors.routeCheckOtherPin", { address: url.host })));
      socket.removeListener("error", fail);
      socket.setTimeout(0);
      resolve(socket);
    });
  });
}

/**
 * Asks the route for this household's identity, as a phone would: with the route's own trust (the
 * system's certificate check or its pinned key) and its Cloudflare Access token when one guards it.
 * It counts as reached only when the answer is this household's instance, so a proxy pointed at
 * something else, a sign-in page or a redirect is not mistaken for home. The token goes only to the
 * route's own address, once it is trusted, and is never returned.
 */
export async function reachRoute(route: CheckedRoute, { timeoutMs = 5000, ca }: { timeoutMs?: number; ca?: string } = {}): Promise<{ ok: boolean; message: Message | string | null }> {
  let url: URL;
  try {
    url = httpsOrigin(route.url);
  } catch {
    return { ok: false, message: say("errors.routeCheckNotHttps") };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const pinned = route.trustMode === ConnectionTrustMode.pinned ? route.spkiSha256 : null;
  const instanceId = (await ensureConnectionIdentity()).instanceId;
  const started = Date.now();
  let socket: TLSSocket;
  try {
    socket = await trustedSocket(url, pinned, ca, timeoutMs);
  } catch (error) {
    return { ok: false, message: connectionError(error as NodeJS.ErrnoException, url.host, host) };
  }
  const token = storedServiceToken(route);
  return new Promise((resolve) => {
    const address = url.host;
    const done = (ok: boolean, message: Message | string | null) => {
      req.destroy();
      socket.destroy();
      resolve({ ok, message });
    };
    const req = request(
      {
        host: url.host,
        path: "/api/v1/connection/identity",
        method: "GET",
        headers: { host: url.host, accept: "application/json", [ROUTE_CHECK_HEADER]: "1", ...(token ? { "cf-access-client-id": token.clientId, "cf-access-client-secret": token.clientSecret } : {}) },
        createConnection: () => socket,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          const status = res.statusCode!; // An answer always has one.
          return done(false, say(status >= 300 && status < 400 ? "errors.routeCheckRedirect" : "errors.routeCheckStatus", { address, status }));
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 64_000) done(false, say("errors.routeCheckNotFamilyFi", { address }));
        });
        res.on("end", () => {
          let answered: unknown;
          try {
            answered = (JSON.parse(body) as { instanceId?: unknown }).instanceId;
          } catch {
            answered = undefined;
          }
          if (answered === instanceId) return done(true, null);
          done(false, say(typeof answered === "string" ? "errors.routeCheckOtherFamilyFi" : "errors.routeCheckNotFamilyFi", { address }));
        });
      },
    );
    req.setTimeout(Math.max(1, timeoutMs - (Date.now() - started)), () => done(false, say("errors.pinNoAnswer", { host: address, count: timeoutMs / 1000 })));
    req.once("error", (error: NodeJS.ErrnoException) => done(false, connectionError(error, url.host, host)));
    req.end();
  });
}

/**
 * Checks a route and records what was found on it, unless the route changed address, trust or
 * Access token meanwhile: that change cleared its evidence, and this check was of the old route.
 * Answers with what the route now holds, for `reachabilityOf`.
 */
export async function checkRoute(id: string, options?: Parameters<typeof reachRoute>[1]): Promise<Evidence | null> {
  const route = await prisma().connectionEndpoint.findUnique({ where: { id } });
  if (!route) return null;
  const { ok, message } = await reachRoute(route, options);
  const { url, trustMode, spkiSha256, edgeAuth, edgeTokenVersion } = route;
  await prisma().connectionEndpoint.updateMany({
    where: { id, url, trustMode, spkiSha256, edgeAuth, edgeTokenVersion },
    data: { checkedAt: new Date(), checkResult: ok ? RouteCheckResult.reached : RouteCheckResult.failed, checkMessage: message && saveMessage(message) },
  });
  return prisma().connectionEndpoint.findUnique({ where: { id } });
}
