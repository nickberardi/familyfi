/**
 * Pairing and the companion transport against a fake household: identity, the claim (which signs the
 * phone in), unpairing and the route list, over a transport that records every request. The household's key is made and used the
 * way the server makes and uses it (`src/server/connection.ts`), and the code the way it encodes one.
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { TransportError } from "@/lib/api-client";
import { apiCompatCopy, API_VERSION, MIN_APP_API_VERSION, type HealthVersions } from "@/lib/api-compat";
import {
  LOCAL_NETWORK_DENIED,
  LOCAL_NETWORK_OFF,
  PAIRING_CODE_OTHER_CLIENT,
  PAIRING_UNREACHABLE,
  ROUTES_UNREACHABLE,
  claimHousehold,
  companionStaleMessage,
  needsLocalNetwork,
  pairingFailure,
  refreshRoutes,
  routeCheckError,
  verifyHousehold,
} from "@/lib/companion-pairing";
import { companionOfflineGuard } from "@/lib/household-store";
import {
  createCompanionRequest,
  LAN_CONNECT_TIMEOUT_MS,
  orderRoutes,
  forgetLanTries,
  LAN_RETRY_MS,
  type DeviceNetwork,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "@/lib/companion-request";
import { REFRESH_REUSE_GRACE_MS } from "@/lib/constants";
import { createHouseList, FIRST_HOUSE } from "@/lib/companion-houses";
import { createCompanionSession, type SecureStorage } from "@/lib/companion-session";
import { IDENTITY_MISMATCH, MANIFEST_MISSING_ENDPOINT, MANIFEST_SIGNATURE_INVALID, type EndpointCredential } from "@/lib/companion-trust";
import { PAIRING_CODE_INCOMPLETE } from "@/lib/pairing-code";
import type { ConnectionRoute } from "@/lib/types";
import { instanceFingerprint } from "@/server/connection";
import { encodePairingCode } from "@/server/pairing-code";
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { tableFor } from "@/i18n/tables";
import { createWords } from "@/i18n/words";

const LAN: ConnectionRoute = {
  id: "r-lan",
  url: "https://familyfi.home",
  kind: "own",
  transport: "lan",
  trustMode: "pinned",
  spkiSha256: "p".repeat(43),
  priority: 0,
  enabled: true,
  edgeAuth: "none",
  edgeTokenVersion: null,
};
const EDGE: ConnectionRoute = {
  ...LAN,
  id: "r-edge",
  url: "https://familyfi.example.com",
  transport: "cloudflare",
  trustMode: "system",
  spkiSha256: null,
  priority: 1,
  edgeAuth: "serviceToken",
  edgeTokenVersion: 1,
};
const CREDENTIAL: EndpointCredential = {
  endpointId: "r-edge",
  version: 1,
  clientId: "id.access",
  clientSecret: "secret",
};

const CURRENT_HEALTH: HealthVersions = { version: API_VERSION, apiVersion: API_VERSION, minAppApiVersion: MIN_APP_API_VERSION };

function household({
  manifestEndpoints = [LAN, EDGE],
  otherSigner = false,
  health = CURRENT_HEALTH as HealthVersions | null,
  claimSession = { username: "admin", displayName: "An adult", kind: "recovery", expiresAt: "2030-01-01T00:00:00Z" } as Record<string, string>,
  instanceId = "ff_home",
} = {}) {
  let signed = 1_000;
  const keys = generateKeyPairSync("ed25519");
  const signer = otherSigner ? generateKeyPairSync("ed25519") : keys;
  const x = (keys.publicKey.export({ format: "jwk" }) as { x: string }).x;
  const fingerprint = instanceFingerprint(JSON.stringify({ x }));
  const manifest = (body: unknown) => {
    const bytes = Buffer.from(JSON.stringify(body));
    return {
      signedPayload: bytes.toString("base64url"),
      signature: sign(null, bytes, signer.privateKey).toString("base64url"),
    };
  };
  const calls: TransportRequest[] = [];
  const routes: Record<string, (request: TransportRequest) => TransportResponse> = {
    "GET /api/v1/connection/identity": () =>
      json(200, {
        protocolVersion: 1,
        householdName: "A household",
        instanceId,
        publicKey: { kty: "OKP", crv: "Ed25519", x },
        keyFingerprint: fingerprint,
      }),
    ...(health ? { "GET /api/v1/health": () => json(200, { ok: true, ...health }) } : {}),
    "POST /api/v1/paired/invites/cm1/claim": () =>
      json(200, {
        device: { id: "dev-1", displayName: "A phone", clientType: "app", scope: "app:full" },
        session: claimSession,
        token: "bearer-1",
        tokenType: "Bearer",
        refreshToken: "refresh-1",
        refreshExpiresAt: "2030-03-01T00:00:00Z",
        connection: {
          endpoint: LAN,
          manifest: manifest({
            instanceId,
            // As a 2.2.2 server signs it: a newer sequence in every manifest.
            sequence: ++signed,
            endpoints: manifestEndpoints,
            edgeCredentials: manifestEndpoints.includes(EDGE) ? [CREDENTIAL] : [],
          }),
        },
      }),
    "DELETE /api/v1/paired/devices/dev-1": () => json(200, { ok: true }),
    "GET /api/v1/connection": () =>
      json(200, {
        endpointManifest: manifest({
          instanceId,
          sequence: ++signed,
          endpoints: [LAN, { ...EDGE, edgeTokenVersion: 2 }],
          edgeCredentials: [{ ...CREDENTIAL, version: 2, clientSecret: "rotated" }],
        }),
      }),
  };
  const transport: Transport = async (request) => {
    calls.push(request);
    const url = new URL(request.url);
    const handler = routes[`${request.method} ${url.pathname}`];
    return handler ? handler(request) : json(404, { error: { code: "not_found", message: "No route" } });
  };
  const code = encodePairingCode({ version: 1, url: LAN.url, code: "cm1.token-1", fingerprint, pin: LAN.spkiSha256! });
  return { transport, calls, code, fingerprint };
}

const json = (status: number, body: unknown): TransportResponse => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

describe("pairing a phone", () => {
  it("words an answer that says nothing itself in the language given", async () => {
    const table = tableFor("en");
    const words = () => createWords("en", { ...table, connect: { ...table.connect, requestFailed: "Nope." } });
    const home = household();
    const pending = await verifyHousehold(home.transport, home.code, "app", words);
    const silent: Transport = async () => json(500, null);
    await expect(verifyHousehold(silent, home.code, "app", words)).rejects.toThrow("Nope.");
    await expect(claimHousehold(silent, pending, "A phone", undefined, words)).rejects.toThrow("Nope.");
  });

  it("verifies the household, and claims only when asked, which signs the phone in with no password or device credential", async () => {
    const home = household();
    const pending = await verifyHousehold(home.transport, home.code, "app", () => ENGLISH);
    expect(pending.identity.householdName).toBe("A household");
    // Verifying sends two unauthenticated reads, pinned to the code's certificate, and spends nothing.
    expect(home.calls.map((call) => [call.method, new URL(call.url).pathname, call.trustMode, call.pin])).toEqual([
      ["GET", "/api/v1/connection/identity", "pinned", LAN.spkiSha256],
      ["GET", "/api/v1/health", "pinned", LAN.spkiSha256],
    ]);

    const { profile, edgeCredentials, session } = await claimHousehold(home.transport, pending, "A phone", undefined, () => ENGLISH);
    expect(profile).toEqual({
      instanceId: "ff_home",
      householdName: "A household",
      keyFingerprint: home.fingerprint,
      publicKeyX: expect.any(String),
      deviceId: "dev-1",
      endpoints: [LAN, EDGE],
      sequence: expect.any(Number),
    });
    expect(edgeCredentials).toEqual([CREDENTIAL]);
    expect(session).toEqual({
      token: "bearer-1",
      refreshToken: "refresh-1",
      session: { username: "admin", displayName: "An adult", kind: "recovery", expiresAt: "2030-01-01T00:00:00Z" },
    });
    expect([home.calls[2]!.method, new URL(home.calls[2]!.url).pathname]).toEqual(["POST", "/api/v1/paired/invites/cm1/claim"]);
    expect(JSON.parse(home.calls[2]!.body!)).toEqual({ token: "token-1", deviceName: "A phone" });
  });

  it("never reaches the network for a malformed code, and never claims for a household the code did not name", async () => {
    const home = household();
    await expect(
      verifyHousehold(
        home.transport,
        Buffer.from(JSON.stringify({ version: 1, url: "http://x", code: "a.b", fingerprint: "f" })).toString(
          "base64url",
        ),
        "app",
        () => ENGLISH,
      ),
    ).rejects.toThrow(ENGLISH.t(PAIRING_CODE_INCOMPLETE));
    expect(home.calls).toEqual([]);

    const impostor = household();
    await expect(verifyHousehold(impostor.transport, home.code, "app", () => ENGLISH)).rejects.toThrow(ENGLISH.t(IDENTITY_MISMATCH));
    expect(impostor.calls.map((call) => call.method)).toEqual(["GET"]); // the code was never spent, nor its health asked
  });

  it("reads only a code made for this client, before reaching the household, and asks for that client's floor", async () => {
    const home = household();
    const meCode = (clientType?: string) =>
      encodePairingCode({ version: 1, url: LAN.url, code: "cm1.token-1", fingerprint: home.fingerprint, pin: LAN.spkiSha256!, ...(clientType ? { clientType } : {}) });
    // FamilyFi Me never spends the app's code, nor one from before codes named their client.
    await expect(verifyHousehold(home.transport, meCode("app"), "me", () => ENGLISH)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.me));
    // The app never spends a child's phone's code, or an agent's.
    await expect(verifyHousehold(home.transport, meCode("me"), "app", () => ENGLISH)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.app));
    await expect(verifyHousehold(home.transport, meCode("agent"), "app", () => ENGLISH)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.app));
    expect(home.calls).toEqual([]);

    await expect(verifyHousehold(home.transport, meCode("me"), "me", () => ENGLISH)).resolves.toMatchObject({ code: { clientType: "me" } });
    await expect(verifyHousehold(home.transport, meCode("app"), "app", () => ENGLISH)).resolves.toMatchObject({ code: { clientType: "app" } });
    expect(home.calls.filter((call) => new URL(call.url).pathname === "/api/v1/health").map((call) => new URL(call.url).search)).toEqual([
      "?clientType=me",
      "?clientType=app",
    ]);
  });

  it("stops before spending the code when this app and the server can't read each other", async () => {
    // The server no longer serves this app: it needs an update.
    const newer = household({ health: { version: "99.0.0", apiVersion: "99.0.0", minAppApiVersion: "99.0.0" } });
    await expect(verifyHousehold(newer.transport, newer.code, "app", () => ENGLISH)).rejects.toThrow(apiCompatCopy(ENGLISH).pairApp);
    // A server from before apiVersion, older than this app can read.
    const older = household({ health: { version: "0.34.0" } });
    await expect(verifyHousehold(older.transport, older.code, "app", () => ENGLISH)).rejects.toThrow(apiCompatCopy(ENGLISH).pairServer);
    expect(pairingFailure(await verifyHousehold(older.transport, older.code, "app", () => ENGLISH).catch((error: unknown) => error), true, ENGLISH)).toEqual({
      message: apiCompatCopy(ENGLISH).pairServer,
      settings: false,
    });
    expect(older.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("tells FamilyFi Me that a server from before codes named their client needs an update", async () => {
    // A 1.4 server's code names no client type, and that server has no Pair FamilyFi Me.
    const older = household({ health: { version: "1.4.0", apiVersion: "1.4.0", minAppApiVersion: "0.36.0" } });
    const code = encodePairingCode({ version: 1, url: LAN.url, code: "cm1.token-1", fingerprint: older.fingerprint, pin: LAN.spkiSha256! });
    await expect(verifyHousehold(older.transport, code, "me", () => ENGLISH)).rejects.toThrow(apiCompatCopy(ENGLISH).pairServer);
    expect(older.calls.map((call) => new URL(call.url).pathname)).toEqual(["/api/v1/health"]);
    // A server that can be read, or whose health can't be, still names the code as the app's.
    const current = household();
    await expect(verifyHousehold(current.transport, code, "me", () => ENGLISH)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.me));
    const quiet = household({ health: null });
    await expect(verifyHousehold(quiet.transport, code, "me", () => ENGLISH)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.me));
    expect([...older.calls, ...current.calls, ...quiet.calls].some((call) => call.method === "POST")).toBe(false);
  });

  it("pairs when the health read fails, which decides nothing", async () => {
    const quiet = household({ health: null });
    await expect(verifyHousehold(quiet.transport, quiet.code, "app", () => ENGLISH)).resolves.toMatchObject({ identity: { householdName: "A household" } });
  });

  it("refuses a claim whose manifest another key signed, or that leaves out the route it paired over", async () => {
    const forged = household({ otherSigner: true });
    await expect(
      claimHousehold(forged.transport, await verifyHousehold(forged.transport, forged.code, "app", () => ENGLISH), "A phone", undefined, () => ENGLISH),
    ).rejects.toThrow(ENGLISH.t(MANIFEST_SIGNATURE_INVALID));

    const moved = household({ manifestEndpoints: [EDGE] });
    await expect(
      claimHousehold(moved.transport, await verifyHousehold(moved.transport, moved.code, "app", () => ENGLISH), "A phone", undefined, () => ENGLISH),
    ).rejects.toThrow(ENGLISH.t(MANIFEST_MISSING_ENDPOINT));
  });

  it("refreshes routes only from a manifest the trusted key signed, and moves Access tokens up", async () => {
    const home = household();
    const { profile, edgeCredentials } = await claimHousehold(
      home.transport,
      await verifyHousehold(home.transport, home.code, "app", () => ENGLISH),
      "A phone",
      undefined,
      () => ENGLISH,
    );
    const request = createCompanionRequest(home.transport, {
      words: () => ENGLISH,
      routes: () => profile.endpoints,
      edgeCredentials: () => edgeCredentials,
      token: () => "bearer-1",
    });
    const refreshed = await refreshRoutes(request, profile, edgeCredentials);
    expect(refreshed.edgeCredentials).toEqual([{ ...CREDENTIAL, version: 2, clientSecret: "rotated" }]);
  });
});

describe("companion requests", () => {
  const routes = [LAN, EDGE];
  const unreachable = async () => Promise.reject(new TransportError(new Error("unreachable"), ENGLISH));

  it("moves a read to the next route when one is unreachable, and sends Access headers only there", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(LAN.url) ? unreachable() : json(200, { ok: true });
    };
    const request = createCompanionRequest(transport, {
      words: () => ENGLISH,
      routes: () => routes,
      edgeCredentials: () => [CREDENTIAL],
      token: () => "bearer-1",
    });
    await expect(request("/api/v1/groups")).resolves.toEqual({ ok: true });
    expect(calls.map((call) => new URL(call.url).origin)).toEqual([LAN.url, EDGE.url]);
    expect(calls[0]!.headers["CF-Access-Client-Id"]).toBeUndefined();
    expect(calls[1]!.headers).toMatchObject({
      "CF-Access-Client-Id": "id.access",
      "CF-Access-Client-Secret": "secret",
      Authorization: "Bearer bearer-1",
    });
  });

  it("never retries a household write on another route", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      calls.push(request);
      return unreachable();
    };
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => routes, edgeCredentials: () => [CREDENTIAL] });
    await expect(request("/api/v1/groups/g/rules/internet/pause", { method: "POST", body: {} })).rejects.toBeInstanceOf(
      TransportError,
    );
    expect(calls).toHaveLength(1);
  });

  it("sends a write to the route that last answered, after a read has failed over", async () => {
    const calls: TransportRequest[] = [];
    let active: string | null = null;
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(LAN.url) ? unreachable() : json(200, { ok: true });
    };
    const request = createCompanionRequest(transport, {
      words: () => ENGLISH,
      routes: () => routes,
      edgeCredentials: () => [CREDENTIAL],
      activeRouteId: () => active,
      onRoute: (route) => void (active = route.id),
    });
    await request("/api/v1/groups");
    calls.length = 0;
    await expect(request("/api/v1/groups/g/rules/internet/pause", { method: "POST", body: {} })).resolves.toEqual({ ok: true });
    expect(calls.map((call) => new URL(call.url).origin)).toEqual([EDGE.url]);
  });

  it("moves a sign-in to the next route when one is unreachable", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(LAN.url) ? unreachable() : json(200, { ok: true });
    };
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => routes, edgeCredentials: () => [CREDENTIAL] });
    await expect(request("/api/v1/auth/login", { method: "POST", body: {} })).resolves.toEqual({ ok: true });
    expect(calls.map((call) => new URL(call.url).origin)).toEqual([LAN.url, EDGE.url]);
  });

  it("treats a Cloudflare Access wall as the route being unavailable, not as signed out", async () => {
    const transport: Transport = async (request) =>
      request.url.startsWith(LAN.url)
        ? { status: 302, headers: { Location: "https://team.cloudflareaccess.com/login" }, body: "" }
        : json(200, { ok: true });
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => routes, edgeCredentials: () => [CREDENTIAL] });
    await expect(request("/api/v1/groups")).resolves.toEqual({ ok: true });
  });

  it("moves on from a tunnel Cloudflare says is gone, as a quick tunnel's old address is after a restart", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(EDGE.url) ? { status: 530, headers: { "Content-Type": "text/html" }, body: "<html>Error 1033</html>" } : json(200, { ok: true });
    };
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => [EDGE, LAN], edgeCredentials: () => [CREDENTIAL] });
    await expect(request("/api/v1/groups")).resolves.toEqual({ ok: true });
    expect(calls.map((call) => new URL(call.url).origin)).toEqual([EDGE.url, LAN.url]);
  });

  it("still reports FamilyFi's own unavailable answer as the household's error", async () => {
    const transport: Transport = async () => json(502, { error: { code: "unavailable", message: "FamilyFi is starting. Try again shortly." } });
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => [EDGE, LAN], edgeCredentials: () => [CREDENTIAL] });
    await expect(request("/api/v1/groups")).rejects.toMatchObject({ status: 502 });
  });

  it("gives up on a route for a session refresh within half the server's grace, so the next route can still use the token", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(LAN.url) ? unreachable() : json(200, { ok: true });
    };
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => routes, edgeCredentials: () => [CREDENTIAL] });
    await request("/api/v1/auth/refresh", { method: "POST", body: { refreshToken: "r" } });
    await request("/api/v1/groups");
    const [lan, edge, read] = calls;
    expect(lan!.timeoutMs * 2).toBeLessThanOrEqual(REFRESH_REUSE_GRACE_MS);
    expect(edge!.timeoutMs).toBe(lan!.timeoutMs);
    expect(read!.timeoutMs).toBeGreaterThan(REFRESH_REUSE_GRACE_MS);
  });

  it("tries a home-network route last on cellular, unless it last answered there", () => {
    const order = (...args: Parameters<typeof orderRoutes>) => orderRoutes(...args).map((route) => route.id);
    expect(order(routes, null, { kind: "cellular" })).toEqual([EDGE.id, LAN.id]);
    expect(order(routes, null, { kind: "wifi", key: "192.168.1.0/24" })).toEqual([LAN.id, EDGE.id]);
    expect(order(routes, null, null)).toEqual([LAN.id, EDGE.id]);
    // A phone that reached home over a VPN on cellular starts there again.
    expect(order(routes, LAN.id, { kind: "cellular" })).toEqual([LAN.id, EDGE.id]);
    expect(order([LAN, { ...EDGE, enabled: false }], null, { kind: "cellular" })).toEqual([LAN.id]);
  });

  it("gives a home-network route a short connect limit only where another route can answer instead", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(LAN.url) ? unreachable() : json(200, { ok: true });
    };
    const over = (list: typeof routes, network: "wifi" | "cellular" = "wifi") =>
      createCompanionRequest(transport, { words: () => ENGLISH, routes: () => list, edgeCredentials: () => [CREDENTIAL], network: () => ({ kind: network }) });

    await over(routes)("/api/v1/groups");
    expect(calls.map((call) => call.connectTimeoutMs)).toEqual([LAN_CONNECT_TIMEOUT_MS, undefined]);

    // A write may have landed once it was sent, so it is never cut short to try another route.
    calls.length = 0;
    await expect(over(routes)("/api/v1/groups/g/rules/internet/pause", { method: "POST", body: {} })).rejects.toBeInstanceOf(TransportError);
    expect(calls.map((call) => call.connectTimeoutMs)).toEqual([undefined]);

    // A lone home route, or one tried last, keeps the whole timeout.
    calls.length = 0;
    await expect(over([LAN])("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
    await over(routes, "cellular")("/api/v1/groups");
    expect(calls.map((call) => [new URL(call.url).origin, call.connectTimeoutMs])).toEqual([
      [LAN.url, undefined],
      [EDGE.url, undefined],
    ]);
  });

  it("tries the home route first on Wi-Fi now and then, while another route answers there", async () => {
    forgetLanTries();
    const calls: TransportRequest[] = [];
    let atHome = false;
    let active: string | null = EDGE.id;
    let now = 0;
    const transport: Transport = async (request) => {
      calls.push(request);
      return request.url.startsWith(LAN.url) && !atHome ? unreachable() : json(200, { ok: true });
    };
    const over = (network: DeviceNetwork) =>
      createCompanionRequest(transport, {
        words: () => ENGLISH,
        routes: () => routes,
        edgeCredentials: () => [CREDENTIAL],
        activeRouteId: () => active,
        onRoute: (route) => void (active = route.id),
        network: () => network,
        now: () => now,
      });
    const wifi = over({ kind: "wifi", key: "192.168.1.0/24" });
    const origins = () => calls.splice(0).map((call) => new URL(call.url).origin);

    // Away from home: one short try, then Cloudflare, and not again for a while.
    await wifi("/api/v1/groups");
    expect(calls.map((call) => call.connectTimeoutMs)).toEqual([LAN_CONNECT_TIMEOUT_MS, undefined]);
    expect(origins()).toEqual([LAN.url, EDGE.url]);
    now += LAN_RETRY_MS - 1;
    await wifi("/api/v1/groups");
    expect(origins()).toEqual([EDGE.url]);

    // Never a write, a refresh, or on cellular.
    now += 1;
    await wifi("/api/v1/groups/g/rules/internet/pause", { method: "POST", body: {} });
    await wifi("/api/v1/auth/refresh", { method: "POST", body: { refreshToken: "r" } });
    await over({ kind: "cellular" })("/api/v1/groups");
    expect(origins()).toEqual([EDGE.url, EDGE.url, EDGE.url]);

    // At home it answers, and stays the route that answers.
    atHome = true;
    await wifi("/api/v1/groups");
    await wifi("/api/v1/groups");
    expect(origins()).toEqual([LAN.url, LAN.url]);
    expect(active).toBe(LAN.id);
  });

  it("refuses any path outside /api/v1", async () => {
    const request = createCompanionRequest(household().transport, { words: () => ENGLISH, routes: () => routes, edgeCredentials: () => [] });
    await expect(request("/openapi")).rejects.toThrow("Not an /api/v1 path");
  });
});

describe("a companion session", () => {
  const memory = (): SecureStorage & { keys: () => string[]; values: Map<string, string> } => {
    const values = new Map<string, string>();
    return {
      values,
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => void values.set(key, value),
      delete: async (key) => void values.delete(key),
      keys: () => [...values.keys()].sort(),
    };
  };

  it("as FamilyFi Me, spends only a FamilyFi Me code, refusing the app's after reading no more than its health", async () => {
    const home = household();
    const storage = memory();
    const child = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage, deviceName: () => "A phone", client: "me" });
    await child.load();
    await expect(child.verify(home.code)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.me));
    expect(child.getState().pending).toBeNull();
    // A code naming no client asks the server's health first, in case it is too old for FamilyFi Me.
    expect(home.calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual(["GET /api/v1/health"]);
    const meCode = encodePairingCode({ version: 1, url: LAN.url, code: "cm1.token-1", fingerprint: home.fingerprint, pin: LAN.spkiSha256!, clientType: "me" });
    await child.verify(meCode);
    expect(child.getState().pending?.code.clientType).toBe("me");
    // The code's client type is unsigned: an app code edited to say "me" claims, but the phone keeps
    // nothing from a sign-in that isn't a child's, and revokes it.
    await expect(child.trust()).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.me));
    expect(child.getState()).toMatchObject({ status: "unpaired", pending: null, session: null });
    expect(storage.keys()).toEqual([]);
    await settle(() => home.calls.some((call) => call.method === "DELETE"));
    // A child's sign-in for its group is kept.
    const family = household({ claimSession: { username: "device:dev-1", displayName: "Emma", kind: "person", personId: "g1", expiresAt: "2030-01-01T00:00:00Z" } });
    const phone = createCompanionSession({ words: () => ENGLISH, transport: family.transport, storage: memory(), deviceName: () => "A phone", client: "me" });
    await phone.verify(encodePairingCode({ version: 1, url: LAN.url, code: "cm1.token-1", fingerprint: family.fingerprint, pin: LAN.spkiSha256!, clientType: "me" }));
    await phone.trust();
    expect(phone.getState()).toMatchObject({ status: "signedIn", session: { session: { kind: "person", personId: "g1" } } });
    // FamilyFi Me on a TV keeps its sign-in for its Things group the same way.
    const den = household({ claimSession: { username: "device:dev-1", displayName: "Den TV", kind: "person", personId: "t1", expiresAt: "2030-01-01T00:00:00Z" } });
    const tv = createCompanionSession({ words: () => ENGLISH, transport: den.transport, storage: memory(), deviceName: () => "Den TV", client: "me-tv" });
    await tv.verify(encodePairingCode({ version: 1, url: LAN.url, code: "cm1.token-1", fingerprint: den.fingerprint, pin: LAN.spkiSha256!, clientType: "me-tv" }));
    await tv.trust();
    expect(tv.getState()).toMatchObject({ status: "signedIn", session: { session: { personId: "t1" } } });
    // The app's session, without a client, refuses the child's code.
    const app = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage: memory(), deviceName: () => "A phone" });
    await expect(app.verify(meCode)).rejects.toThrow(ENGLISH.t(PAIRING_CODE_OTHER_CLIENT.app));
  });

  it("pairs, which signs the phone in, lands the next launch signed in, and unpairs by revoking it on the server", async () => {
    const home = household();
    const storage = memory();
    const session = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage, deviceName: () => "A phone" });
    await session.load();
    expect(session.getState().status).toBe("unpaired");

    await session.verify(home.code);
    expect(session.getState().pending?.identity.householdName).toBe("A household");
    expect(storage.keys()).toEqual([]); // nothing kept before the person trusts it
    await session.trust();
    expect(session.getState()).toMatchObject({ status: "signedIn", pending: null, session: { token: "bearer-1", refreshToken: "refresh-1" } });
    expect(storage.keys()).toEqual(["bearerSession", "connectionProfile", "edgeCredentials"]);

    const relaunch = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage, deviceName: () => "A phone" });
    await relaunch.load();
    expect(relaunch.getState()).toMatchObject({ status: "signedIn", profile: { deviceId: "dev-1" } });

    await relaunch.unpair();
    expect(relaunch.getState()).toMatchObject({ status: "unpaired", profile: null, session: null });
    expect(storage.keys()).toEqual([]);
    await settle(() => home.calls.some((call) => call.method === "DELETE"));
    expect(home.calls.at(-1)).toMatchObject({
      method: "DELETE",
      url: expect.stringMatching(/\/api\/v1\/paired\/devices\/dev-1$/),
      headers: { Authorization: "Bearer bearer-1" },
    });
  });

  it("starts each launch at the route that last answered on its network, and forgets them when unpaired", async () => {
    const home = household();
    let lanUp = false;
    const transport: Transport = async (request) =>
      !lanUp && request.url.startsWith(LAN.url) && new URL(request.url).pathname === "/api/v1/connection"
        ? Promise.reject(new TransportError(new Error("unreachable"), ENGLISH))
        : home.transport(request);
    const storage = memory();
    const CAFE = { kind: "wifi", key: "10.0.0.0/24" } as const;
    const HOME = { kind: "wifi", key: "192.168.1.0/24" } as const;
    const session = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    await session.trust();

    session.setNetwork(CAFE);
    await session.request("/api/v1/connection");
    expect(session.getState().activeRouteId).toBe(EDGE.id);
    // Home again: the café's route is not where it starts.
    session.setNetwork(HOME);
    expect(session.getState().activeRouteId).toBeNull();
    lanUp = true;
    await session.request("/api/v1/connection");
    expect(session.getState().activeRouteId).toBe(LAN.id);

    const relaunch = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    relaunch.setNetwork(CAFE);
    await relaunch.load();
    expect(relaunch.getState().activeRouteId).toBe(EDGE.id);
    relaunch.setNetwork(HOME);
    expect(relaunch.getState().activeRouteId).toBe(LAN.id);
    relaunch.setNetwork(null);
    expect(relaunch.getState().activeRouteId).toBeNull();

    await relaunch.unpair();
    expect(storage.keys()).toEqual([]);
  });

  it("never credits an answer to a network the device moved to while it was on its way", async () => {
    const home = household();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let hold = false;
    const transport: Transport = async (request) => {
      if (hold && new URL(request.url).pathname === "/api/v1/connection") await held;
      return home.transport(request);
    };
    const storage = memory();
    const session = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    await session.trust();
    session.setNetwork({ kind: "wifi", key: "192.168.1.0/24" });

    hold = true;
    const leaving = session.request("/api/v1/connection");
    // Out of the house: the home route answers only after the phone is on cellular.
    session.setNetwork({ kind: "cellular" });
    release();
    await leaving;
    expect(session.getState().activeRouteId).toBeNull();

    const relaunch = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    relaunch.setNetwork({ kind: "cellular" });
    await relaunch.load();
    expect(relaunch.getState().activeRouteId).toBeNull();
  });

  it("keeps a refreshed route list, and for an unchanged one keeps only its newer sequence, quietly", async () => {
    const home = household();
    const storage = memory();
    let writes = 0;
    const counted: SecureStorage = { ...storage, set: async (key, value) => void (writes++, await storage.set(key, value)) };
    const session = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage: counted, deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    await session.trust();
    let announced = 0;
    session.subscribe(() => announced++);

    writes = 0;
    await session.refresh();
    expect(session.getState().profile?.endpoints.find((route) => route.id === EDGE.id)?.edgeTokenVersion).toBe(2);
    expect(writes).toBeGreaterThan(0);

    writes = 0;
    announced = 0;
    const held = session.getState().profile!.sequence!;
    await session.refresh();
    // One write, the profile with its newer sequence, and nothing announced.
    expect([writes, announced]).toEqual([1, 0]);
    expect(session.getState().profile!.sequence).toBeGreaterThan(held);
    expect(JSON.parse(storage.values.get("connectionProfile")!).sequence).toBe(session.getState().profile!.sequence);
  });

  it("never brings back a household forgotten while its routes were being refreshed", async () => {
    const home = household();
    const storage = memory();
    let answer: (() => void) | null = null;
    const slow: Transport = async (request) => {
      if (new URL(request.url).pathname === "/api/v1/connection") await new Promise<void>((resolve) => (answer = resolve));
      return home.transport(request);
    };
    const session = createCompanionSession({ words: () => ENGLISH, transport: slow, storage, deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    await session.trust();

    const refreshing = session.refresh();
    await Promise.resolve();
    await session.lost();
    answer!();
    await refreshing;
    expect(storage.keys()).toEqual([]);
    expect(session.getState()).toMatchObject({ status: "unpaired", profile: null });
  });

  it("never brings back a household forgotten while refreshed routes were being saved", async () => {
    const home = household();
    const storage = memory();
    let saving: (() => void) | null = null;
    let paired = false;
    const slow: SecureStorage = {
      ...storage,
      set: async (key, value) => {
        if (paired && key === "connectionProfile") await new Promise<void>((resolve) => (saving = resolve));
        await storage.set(key, value);
      },
    };
    const session = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage: slow, deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    await session.trust();
    paired = true;

    const refreshing = session.refresh();
    for (let i = 0; i < 20 && !saving; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    await session.lost();
    saving!();
    await refreshing;
    expect(storage.keys()).toEqual([]);
    expect(session.getState()).toMatchObject({ status: "unpaired", profile: null });
  });

  const paired = async (home: ReturnType<typeof household>, transport: Transport, storage: SecureStorage = memory()) => {
    const session = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    await session.trust();
    return session;
  };
  const settle = async (until: () => boolean) => {
    for (let i = 0; i < 20 && !until(); i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it("unpairs at once, without waiting for an unreachable server", async () => {
    const home = household();
    const hanging: Transport = (request) => (request.method === "DELETE" ? new Promise(() => undefined) : home.transport(request));
    const storage = memory();
    const session = await paired(home, hanging, storage);
    await session.unpair();
    expect(session.getState()).toMatchObject({ status: "unpaired", profile: null });
    expect(storage.keys()).toEqual([]);
  });

  it("revokes over the next route when the first can't be reached, so unpairing away from home still revokes it", async () => {
    const home = household();
    const storage = memory();
    await paired(home, home.transport, storage);
    // Away from home: the home route reaches nothing, the Cloudflare route answers.
    const away: Transport = async (request) =>
      request.url.startsWith(LAN.url) ? Promise.reject(new TransportError(new Error("unreachable"), ENGLISH)) : home.transport(request);
    const later = createCompanionSession({ words: () => ENGLISH, transport: away, storage, deviceName: () => "A phone" });
    await later.load();
    await later.unpair();
    await settle(() => home.calls.some((call) => call.method === "DELETE"));
    expect(home.calls.filter((call) => call.method === "DELETE").map((call) => new URL(call.url).origin)).toEqual([new URL(EDGE.url).origin]);
  });

  it("revokes first over the route that last answered on the device's network", async () => {
    const home = household();
    let lanUp = true;
    const transport: Transport = async (request) =>
      !lanUp && request.url.startsWith(LAN.url) ? Promise.reject(new TransportError(new Error("unreachable"), ENGLISH)) : home.transport(request);
    const session = await paired(home, transport);
    // On Wi-Fi the home route comes first, but the Cloudflare route is the one that last answered.
    session.setNetwork({ kind: "wifi", key: "10.0.0.0/24" });
    lanUp = false;
    await session.request("/api/v1/connection");
    expect(session.getState().activeRouteId).toBe(EDGE.id);
    lanUp = true;
    const before = home.calls.length;
    await session.unpair();
    await settle(() => home.calls.slice(before).some((call) => call.method === "DELETE"));
    expect(home.calls.slice(before).map((call) => `${call.method} ${new URL(call.url).origin}`)).toEqual([`DELETE ${new URL(EDGE.url).origin}`]);
  });

  it("renews an expired bearer before revoking, so unpairing a phone left idle still revokes it", async () => {
    const home = household();
    const storage = memory();
    await paired(home, home.transport, storage);
    // An hour later: the stored bearer has run out.
    const held = JSON.parse((await storage.get("bearerSession"))!);
    await storage.set("bearerSession", JSON.stringify({ ...held, session: { ...held.session, expiresAt: "2020-01-01T00:00:00Z" } }));
    const later = createCompanionSession({
      words: () => ENGLISH,
      transport: async (request) =>
        new URL(request.url).pathname === "/api/v1/auth/refresh"
          ? json(200, { session: held.session, token: "bearer-2", refreshToken: "refresh-2" })
          : home.transport(request),
      storage,
      deviceName: () => "A phone",
    });
    await later.load();
    await later.unpair();
    await settle(() => home.calls.some((call) => call.method === "DELETE"));
    expect(home.calls.at(-1)).toMatchObject({ method: "DELETE", headers: { Authorization: "Bearer bearer-2" } });
  });

  it("forgets a phone the household no longer accepts, and lands on setup with no notice", async () => {
    const home = household();
    const storage = memory();
    const session = await paired(home, home.transport, storage);
    await session.lost();
    expect(session.getState()).toMatchObject({ status: "unpaired", profile: null, session: null });
    expect(session.getState()).not.toHaveProperty("notice");
    expect(storage.keys()).toEqual([]);
  });

  it("treats a pairing kept without its session as no pairing", async () => {
    const home = household();
    const storage = memory();
    await paired(home, home.transport, storage);
    await storage.delete("bearerSession");
    const relaunch = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage, deviceName: () => "A phone" });
    await relaunch.load();
    expect(relaunch.getState()).toMatchObject({ status: "unpaired", profile: null });
    expect(storage.keys()).toEqual([]);
  });

  it("drops a household the person rejects without spending its code", async () => {
    const home = household();
    const session = createCompanionSession({ words: () => ENGLISH, transport: home.transport, storage: memory(), deviceName: () => "A phone" });
    await session.load();
    await session.verify(home.code);
    session.reject();
    expect(session.getState().pending).toBeNull();
    expect(home.calls.map((call) => call.method)).toEqual(["GET", "GET"]);
  });

  it("lands on setup when secure storage cannot be read", async () => {
    const storage: SecureStorage = {
      get: async () => Promise.reject(new Error("could not decrypt")),
      set: async () => undefined,
      delete: async () => undefined,
    };
    const session = createCompanionSession({ words: () => ENGLISH, transport: household().transport, storage, deviceName: () => "A phone" });
    await session.load();
    expect(session.getState()).toMatchObject({ status: "unpaired", profile: null, session: null });
  });
});

describe("a companion's wording", () => {
  const unreachable = new TransportError(new Error("refused"), ENGLISH);

  it("points to Settings only when an unreachable household may be refused local network access", () => {
    expect(pairingFailure(unreachable, false, ENGLISH)).toEqual({ message: ENGLISH.t(LOCAL_NETWORK_DENIED), settings: true });
    expect(pairingFailure(unreachable, true, ENGLISH)).toEqual({ message: ENGLISH.t(PAIRING_UNREACHABLE), settings: false });
    expect(pairingFailure(new Error("This isn't a FamilyFi pairing code."), false, ENGLISH)).toEqual({
      message: "This isn't a FamilyFi pairing code.",
      settings: false,
    });
  });

  it("names the permission in the stale message only while it is off", () => {
    expect(companionStaleMessage({ error: companionOfflineGuard(ENGLISH).stale, errorKind: "stale" }, false, ENGLISH)).toBe(ENGLISH.t(LOCAL_NETWORK_OFF));
    expect(companionStaleMessage({ error: companionOfflineGuard(ENGLISH).stale, errorKind: "stale" }, true, ENGLISH)).toBe(companionOfflineGuard(ENGLISH).stale);
    expect(companionStaleMessage({ error: "Saved.", errorKind: null }, false, ENGLISH)).toBe("Saved.");
  });

  it("needs local network access only for an enabled home-network route", () => {
    expect(needsLocalNetwork([LAN, EDGE])).toBe(true);
    expect(needsLocalNetwork([{ ...LAN, enabled: false }, EDGE])).toBe(false);
  });

  it("words a failed route check without pairing copy", () => {
    expect(routeCheckError(unreachable, ENGLISH)).toBe(ENGLISH.t(ROUTES_UNREACHABLE));
    expect(routeCheckError(new Error(ENGLISH.t(MANIFEST_SIGNATURE_INVALID)), ENGLISH)).toBe(ENGLISH.t(MANIFEST_SIGNATURE_INVALID));
  });
});

describe("a device's houses", () => {
  const memory = (
    initial: Record<string, string> = {},
  ): SecureStorage & { keys: () => string[]; values: Map<string, string> } => {
    const values = new Map(Object.entries(initial));
    return {
      values,
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => void values.set(key, value),
      delete: async (key) => void values.delete(key),
      keys: () => [...values.keys()].sort(),
    };
  };
  /** Two households, each its own server; the device reaches whichever `at` names. */
  const twoHouses = () => {
    const town = household({ instanceId: "ff_town" });
    const lake = household({ instanceId: "ff_lake" });
    let at = town;
    const transport: Transport = (request) => at.transport(request);
    return {
      town,
      lake,
      transport,
      go: (house: typeof town) => void (at = house),
    };
  };
  const pair = async (
    list: ReturnType<typeof createHouseList>,
    code: string,
  ) => {
    const session = list.startAdding();
    await session.verify(code);
    await session.trust();
    return list.added();
  };

  it("keeps a device paired before houses as its first and main house, under the keys it always used", async () => {
    const homes = twoHouses();
    const storage = memory();
    const phone = createCompanionSession({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await phone.verify(homes.town.code);
    await phone.trust();

    const list = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await list.load();
    expect(list.getState()).toMatchObject({
      houses: [{ id: FIRST_HOUSE }],
      main: FIRST_HOUSE,
      current: null,
    });
    expect(list.active()?.getState()).toMatchObject({
      status: "signedIn",
      profile: { instanceId: "ff_town" },
    });
    expect(storage.keys()).toEqual([
      "bearerSession",
      "connectionProfile",
      "edgeCredentials",
      "houses",
    ]);
  });

  it("adds a second house under its own keys, keeps the first as main, and both after a relaunch", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await list.load();
    expect(list.getState().houses).toEqual([]);
    expect(list.active()).toBeNull();

    expect(await pair(list, homes.town.code)).toBe("added");
    homes.go(homes.lake);
    expect(await pair(list, homes.lake.code)).toBe("added");
    expect(list.getState()).toMatchObject({
      houses: [{ id: FIRST_HOUSE }, { id: "house-1" }],
      main: FIRST_HOUSE,
    });
    expect(storage.keys()).toEqual(
      [
        "bearerSession",
        "connectionProfile",
        "edgeCredentials",
        "house-1.bearerSession",
        "house-1.connectionProfile",
        "house-1.edgeCredentials",
        "houses",
      ].sort(),
    );

    await list.setCurrent("house-1");
    const relaunch = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await relaunch.load();
    const ids = relaunch
      .getState()
      .houses.map((house) => house.session.getState().profile?.instanceId);
    expect(ids).toEqual(["ff_town", "ff_lake"]);
    expect(relaunch.getState()).toMatchObject({
      main: FIRST_HOUSE,
      current: "house-1",
    });
    expect(relaunch.active()?.getState().profile?.instanceId).toBe("ff_lake");
  });

  it("refuses a household it already holds, and revokes the second sign-in", async () => {
    const homes = twoHouses();
    const list = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage: memory(),
      deviceName: () => "A phone",
    });
    await list.load();
    await pair(list, homes.town.code);
    expect(await pair(list, homes.town.code)).toBe("already_paired");
    expect(list.getState().houses.map((house) => house.id)).toEqual([
      FIRST_HOUSE,
    ]);
    expect(list.getState().houses[0]!.session.getState().status).toBe(
      "signedIn",
    );
    await settle(() =>
      homes.town.calls.some((call) => call.method === "DELETE"),
    );
  });

  it("moves the main house to the one left when the main house is removed, and never reuses a removed house's keys", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await list.load();
    await pair(list, homes.town.code);
    homes.go(homes.lake);
    await pair(list, homes.lake.code);
    await list.setCurrent(FIRST_HOUSE);

    homes.go(homes.town);
    await list.remove(FIRST_HOUSE);
    expect(list.getState()).toMatchObject({
      houses: [{ id: "house-1" }],
      main: "house-1",
      current: null,
    });
    expect(storage.keys().filter((key) => !key.startsWith("house"))).toEqual(
      [],
    );
    await settle(() =>
      homes.town.calls.some((call) => call.method === "DELETE"),
    );

    homes.go(homes.town);
    expect(await pair(list, homes.town.code)).toBe("added");
    expect(list.getState().houses.map((house) => house.id)).toEqual([
      "house-1",
      "house-2",
    ]);
    expect(list.getState().main).toBe("house-1");
  });

  it("drops a house whose household ended the device's sign-in", async () => {
    const homes = twoHouses();
    const list = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage: memory(),
      deviceName: () => "A phone",
    });
    await list.load();
    await pair(list, homes.town.code);
    homes.go(homes.lake);
    await pair(list, homes.lake.code);
    await list.setCurrent("house-1");
    await list.getState().houses[1]!.session.lost();
    await settle(() => list.getState().houses.length === 1);
    expect(list.getState()).toMatchObject({
      houses: [{ id: FIRST_HOUSE }],
      main: FIRST_HOUSE,
      current: null,
    });
  });

  it("ignores a current house it does not hold, and a broken list reads as the first house alone", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await list.load();
    await pair(list, homes.town.code);
    await list.setCurrent("house-9");
    expect(list.getState().current).toBeNull();

    storage.values.set("houses", "{not json");
    const relaunch = createHouseList({
      words: () => ENGLISH,
      transport: homes.transport,
      storage,
      deviceName: () => "A phone",
    });
    await relaunch.load();
    expect(relaunch.getState()).toMatchObject({
      houses: [{ id: FIRST_HOUSE }],
      main: FIRST_HOUSE,
    });
  });

  it("unpairs a house given up on after it signed in, and never hands its keys to the next add", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage, deviceName: () => "A phone" });
    await list.load();
    await pair(list, homes.town.code);
    homes.go(homes.lake);
    const adding = list.startAdding();
    await adding.verify(homes.lake.code);
    await adding.trust();
    await list.cancelAdding();
    expect(list.getState().houses.map((house) => house.id)).toEqual([FIRST_HOUSE]);
    expect(storage.keys().filter((key) => key.startsWith("house-"))).toEqual([]);
    await settle(() => homes.lake.calls.some((call) => call.method === "DELETE"));
    expect(await pair(list, homes.lake.code)).toBe("added");
    expect(list.getState().houses.map((house) => house.id)).toEqual([FIRST_HOUSE, "house-2"]);
  });

  it("leaves no keys behind for a refused duplicate", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage, deviceName: () => "A phone" });
    await list.load();
    await pair(list, homes.town.code);
    expect(await pair(list, homes.town.code)).toBe("already_paired");
    expect(storage.keys().filter((key) => key.startsWith("house-"))).toEqual([]);
  });

  it("drops a listed house whose keys are gone, but keeps one whose keys could not be read", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage, deviceName: () => "A phone" });
    await list.load();
    await pair(list, homes.town.code);
    homes.go(homes.lake);
    await pair(list, homes.lake.code);

    const unreadable = memory(Object.fromEntries(storage.values));
    const get = unreadable.get;
    unreadable.get = async (key) => {
      if (key.startsWith("house-1.")) throw new Error("keychain locked");
      return get(key);
    };
    const locked = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage: unreadable, deviceName: () => "A phone" });
    await locked.load();
    expect(locked.getState().houses.map((house) => house.id)).toEqual([FIRST_HOUSE, "house-1"]);
    // Another house's update is no reason to drop it either.
    locked.getState().houses[0]!.session.setNetwork({ kind: "wifi", key: "10.0.0.0/24" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(locked.getState().houses.map((house) => house.id)).toEqual([FIRST_HOUSE, "house-1"]);

    for (const key of storage.keys().filter((name) => name.startsWith("house-1."))) storage.values.delete(key);
    const relaunch = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage, deviceName: () => "A phone" });
    await relaunch.load();
    expect(relaunch.getState()).toMatchObject({ houses: [{ id: FIRST_HOUSE }], main: FIRST_HOUSE });
  });

  it("never hands out a prefix in use when the stored counter is damaged", async () => {
    const homes = twoHouses();
    const storage = memory();
    const list = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage, deviceName: () => "A phone" });
    await list.load();
    await pair(list, homes.town.code);
    homes.go(homes.lake);
    await pair(list, homes.lake.code);
    await list.remove(FIRST_HOUSE);
    storage.values.set("houses", JSON.stringify({ houses: ["house-1"], main: "house-1", current: null }));
    const relaunch = createHouseList({ words: () => ENGLISH, transport: homes.transport, storage, deviceName: () => "A phone" });
    await relaunch.load();
    homes.go(homes.town);
    expect(await pair(relaunch, homes.town.code)).toBe("added");
    expect(relaunch.getState().houses.map((house) => house.session.getState().profile?.instanceId)).toEqual(["ff_lake", "ff_town"]);
  });

  async function settle(until: () => boolean) {
    for (let i = 0; i < 50 && !until(); i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(until()).toBe(true);
  }
});
