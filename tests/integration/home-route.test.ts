import { ConnectionTransport, ConnectionTrustMode } from "@prisma/client";
import { createServer, type Server } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as listEndpoints } from "@/app/api/v1/connection/endpoints/route";
import { DELETE as deleteEndpoint, PUT as updateEndpoint } from "@/app/api/v1/connection/endpoints/[id]/route";
import { POST as checkEndpoint } from "@/app/api/v1/connection/endpoints/[id]/check/route";
import { PUT as setHome } from "@/app/api/v1/connection/home/route";
import { GET as tunnelState, PUT as setTunnel } from "@/app/api/v1/connection/tunnel/route";
import { POST as createInvite } from "@/app/api/v1/paired/invites/route";
import type { ConnectionRoute, RemoteAccess } from "@/lib/types";
import { prisma } from "@/server/db";
import { spkiSha256 } from "@/server/spki";
import { HOME_ROUTE_PRIORITY, homeCertificate, homePort, homeRouteUrl, startHomePort } from "@/server/tunnel/home-route";
import { request, type SessionAuth } from "../helpers/http";
import { issuedInvite, pairingAdminAuth } from "../helpers/pairing";
import { resetDatabase } from "../helpers/db";

function json(auth: SessionAuth, method: string, body?: unknown): RequestInit & { auth: SessionAuth } {
  return { method, auth, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) };
}

const id = (value: string) => ({ params: Promise.resolve({ id: value }) });

async function saveHome(auth: SessionAuth, url: string | null) {
  const response = await setHome(request("/api/v1/connection/home", json(auth, "PUT", { url })));
  expect(response.status).toBe(200);
}

async function state(auth: SessionAuth): Promise<RemoteAccess> {
  return ((await (await tunnelState(request("/api/v1/connection/tunnel", { auth }))).json()) as { tunnel: RemoteAccess }).tunnel;
}

async function routes(auth: SessionAuth): Promise<ConnectionRoute[]> {
  return ((await (await listEndpoints(request("/api/v1/connection/endpoints", { auth }))).json()) as { endpoints: ConnectionRoute[] }).endpoints;
}

describe("the home route", () => {
  let auth: SessionAuth;
  beforeEach(async () => {
    await resetDatabase();
    auth = await pairingAdminAuth();
  });

  it("builds its address from the home network address's host, on the home port", () => {
    expect(homePort({})).toBe(7003);
    expect(homePort({ FAMILYFI_HOME_PORT: "8443" })).toBe(8443);
    expect(homePort({ FAMILYFI_HOME_PORT: "not a port" })).toBeNull();
    expect(homeRouteUrl("http://192.168.1.20:3000", 7003)).toBe("https://192.168.1.20:7003");
    expect(homeRouteUrl("http://familyfi.home.arpa", 7003)).toBe("https://familyfi.home.arpa:7003");
    expect(homeRouteUrl(null, 7003)).toBeNull();
    expect(homeRouteUrl("http://192.168.1.20", null)).toBeNull();
    expect(homeRouteUrl("not an address", 7003)).toBeNull();
  });

  it("leaves an address a My domain route already uses to that route", async () => {
    await prisma().connectionEndpoint.create({
      data: { url: "https://192.168.1.20:7003", kind: "own", transport: ConnectionTransport.lan, trustMode: ConnectionTrustMode.system, enabled: true },
    });
    await saveHome(auth, "http://192.168.1.20:3000");
    expect((await state(auth)).homeEndpointId).toBeNull();
  });

  it("comes with the home network address, pinned to the home port's certificate, and lets a phone pair with Remote access Off", async () => {
    expect((await state(auth)).homeEndpointId).toBeNull();
    await saveHome(auth, "http://192.168.1.20:3000");

    const tunnel = await state(auth);
    expect(tunnel).toMatchObject({ mode: "off", endpointId: null });
    const home = (await routes(auth)).find((route) => route.id === tunnel.homeEndpointId);
    const { pin } = await homeCertificate();
    expect(home).toMatchObject({ url: "https://192.168.1.20:7003", kind: "own", transport: "lan", trustMode: "pinned", spkiSha256: pin, priority: HOME_ROUTE_PRIORITY, enabled: true });

    const response = await createInvite(request("/api/v1/paired/invites", json(auth, "POST", { clientType: "app", endpointId: home!.id, displayName: "Kitchen phone" })));
    expect(response.status).toBe(201);
    const { payload } = await issuedInvite(response);
    expect(payload).toMatchObject({ url: "https://192.168.1.20:7003", pin });
  });

  it("follows the home network address, keeping its pin, and stays when the address is cleared", async () => {
    await saveHome(auth, "http://192.168.1.20:3000");
    const first = (await state(auth)).homeEndpointId!;
    const { pin } = await homeCertificate();
    await saveHome(auth, "http://familyfi.home.arpa");
    expect((await state(auth)).homeEndpointId).toBe(first);
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: first } })).toMatchObject({ url: "https://familyfi.home.arpa:7003", spkiSha256: pin });

    // Phones may still reach it at the last address.
    await saveHome(auth, null);
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: first } })).toMatchObject({ url: "https://familyfi.home.arpa:7003", enabled: true });
  });

  it("stays on whatever Remote access publishes", async () => {
    await saveHome(auth, "http://192.168.1.20:3000");
    const home = (await state(auth)).homeEndpointId!;
    const domain = await prisma().connectionEndpoint.create({ data: { url: "https://familyfi.example.com", transport: "lan" } });

    expect((await setTunnel(request("/api/v1/connection/tunnel", json(auth, "PUT", { mode: "named", endpointId: domain.id })))).status).toBe(200);
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: home } })).toMatchObject({ enabled: true });

    expect((await setTunnel(request("/api/v1/connection/tunnel", json(auth, "PUT", { mode: "off" })))).status).toBe(200);
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: home } })).toMatchObject({ enabled: true });
    expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: domain.id } })).toMatchObject({ enabled: false });

    // Remote access never publishes it as a household route.
    const refused = await setTunnel(request("/api/v1/connection/tunnel", json(auth, "PUT", { mode: "named", endpointId: home })));
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });

  it("is FamilyFi's to change: a household can't edit, delete or check it", async () => {
    await saveHome(auth, "http://192.168.1.20:3000");
    const home = (await state(auth)).homeEndpointId!;
    const path = `/api/v1/connection/endpoints/${home}`;
    const update = await updateEndpoint(request(path, json(auth, "PUT", { url: "https://192.168.1.21:7003", transport: "lan", trustMode: "system", priority: 0 })), id(home));
    const remove = await deleteEndpoint(request(path, json(auth, "DELETE")), id(home));
    const check = await checkEndpoint(request(`${path}/check`, json(auth, "POST")), id(home));
    for (const response of [update, remove, check]) {
      expect(response.status).toBe(409);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe("managed_route");
    }
  });

  describe("its port", () => {
    let upstream: Server;
    let gateway: { server: Server } | null = null;
    afterEach(async () => {
      await new Promise((resolve) => gateway?.server.close(resolve) ?? resolve(null));
      await new Promise((resolve) => upstream.close(resolve));
      gateway = null;
    });

    /** A GET that trusts only the home certificate, as a phone does by its pin; it names no host. */
    async function get(port: number, path: string) {
      const { certificate } = await homeCertificate();
      return new Promise<{ status: number; pin: string | null }>((resolve, reject) => {
        const req = httpsRequest({ host: "127.0.0.1", port, path, ca: certificate, checkServerIdentity: () => undefined }, (res) => {
          const certificate = (res.socket as TLSSocket).getPeerX509Certificate();
          res.resume();
          resolve({ status: res.statusCode ?? 0, pin: certificate ? spkiSha256(certificate) : null });
        });
        req.once("error", reject);
        req.end();
      });
    }

    it("serves the phone gateway over HTTPS with the home certificate once there is a home route, and nothing before", async () => {
      upstream = createServer((_req, res) => res.end("{}"));
      await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
      gateway = await startHomePort((upstream.address() as AddressInfo).port, 0);
      const port = (gateway.server.address() as AddressInfo).port;

      await expect(get(port, "/api/v1/health")).rejects.toThrow();

      await saveHome(auth, "http://192.168.1.20:3000");
      // The open check is read at most every five seconds; a fresh port reads it now.
      await new Promise((resolve) => gateway!.server.close(resolve));
      gateway = await startHomePort((upstream.address() as AddressInfo).port, 0);
      const open = (gateway.server.address() as AddressInfo).port;
      expect(await get(open, "/api/v1/health")).toEqual({ status: 200, pin: (await homeCertificate()).pin });
      // Only the API passes, as through any tunnel.
      expect((await get(open, "/settings")).status).toBe(404);
    });
  });
});
