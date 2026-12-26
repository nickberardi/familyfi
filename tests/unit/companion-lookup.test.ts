import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { TransportError } from "@/lib/api-client";
import { lookupRoutes, refreshRoutes, type ConnectionProfile } from "@/lib/companion-pairing";
import { createCompanionRequest, type Transport, type TransportRequest, type TransportResponse } from "@/lib/companion-request";
import { createCompanionSession, type SecureStorage } from "@/lib/companion-session";
import { EDGE_CREDENTIAL_INVALID, MANIFEST_SIGNATURE_INVALID, MANIFEST_WRONG_HOUSEHOLD, verifyManifest, type EndpointCredential } from "@/lib/companion-trust";
import type { ConnectionRoute } from "@/lib/types";

const LOOKUP = "https://lookup.test/v1/h/q3VtR8pLx2NaZk7bWc4FhA";
const HOME: ConnectionRoute = {
  id: "r-home",
  url: "https://192.168.1.20:7003",
  kind: "own",
  transport: "lan",
  trustMode: "pinned",
  spkiSha256: "p".repeat(43),
  priority: 1000,
  enabled: true,
  edgeAuth: "none",
  edgeTokenVersion: null,
};
const OLD: ConnectionRoute = { ...HOME, id: "r-quick", url: "https://old-otter.trycloudflare.com", kind: "quick", transport: "cloudflare", trustMode: "system", spkiSha256: null, priority: 0 };
const NEW: ConnectionRoute = { ...OLD, url: "https://new-otter.trycloudflare.com" };
const CREDENTIAL: EndpointCredential = { endpointId: "r-edge", version: 1, clientId: "id.access", clientSecret: "secret" };

const json = (status: number, body: unknown): TransportResponse => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const unreachable = () => Promise.reject(new TransportError(new Error("unreachable"), ENGLISH));

function household(instanceId = "ff_home") {
  const keys = generateKeyPairSync("ed25519");
  const x = (keys.publicKey.export({ format: "jwk" }) as { x: string }).x;
  const signed = (body: unknown, signer = keys.privateKey) => {
    const bytes = Buffer.from(JSON.stringify(body));
    return { signedPayload: bytes.toString("base64url"), signature: sign(null, bytes, signer).toString("base64url") };
  };
  const profile: ConnectionProfile = {
    instanceId,
    householdName: "A household",
    keyFingerprint: "f".repeat(43),
    publicKeyX: x,
    deviceId: "dev-1",
    endpoints: [OLD, HOME],
    sequence: 1_000,
    lookup: LOOKUP,
  };
  return { profile, signed, instanceId };
}

/** A transport where only the lookup service and the routes in `live` answer. */
function network(answer: () => TransportResponse, live: string[] = []) {
  const calls: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    calls.push(request);
    if (request.url === LOOKUP) return answer();
    if (live.some((origin) => request.url.startsWith(origin))) return json(200, { ok: true, from: new URL(request.url).origin });
    return unreachable();
  };
  return { transport, calls };
}

describe("looking a household up", () => {
  it("takes a newer list its household signed, keeping the home route and the Access tokens it holds", async () => {
    const home = household();
    const { transport, calls } = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW], sequence: 2_000, lookup: LOOKUP }) }));
    const found = await lookupRoutes(transport, home.profile, [CREDENTIAL]);
    expect(found?.profile).toMatchObject({ endpoints: [NEW, HOME], sequence: 2_000, lookup: LOOKUP });
    expect(found?.edgeCredentials).toEqual([CREDENTIAL]);
    // The lookup service is asked with nothing of the phone's: no bearer, no Access token, the platform's trust.
    expect(calls).toEqual([{ url: LOOKUP, method: "GET", headers: { Accept: "application/json" }, trustMode: "system", pin: null, timeoutMs: 10_000 }]);
  });

  it("refuses a list another key signed, or one for another household", async () => {
    const home = household();
    const stranger = generateKeyPairSync("ed25519");
    const forged = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW], sequence: 2_000 }, stranger.privateKey) }));
    await expect(lookupRoutes(forged.transport, home.profile, [])).rejects.toThrow(ENGLISH.t(MANIFEST_SIGNATURE_INVALID));
    const elsewhere = network(() => json(200, { manifest: home.signed({ instanceId: "ff_other", endpoints: [NEW], sequence: 2_000 }) }));
    await expect(lookupRoutes(elsewhere.transport, home.profile, [])).rejects.toThrow(ENGLISH.t(MANIFEST_WRONG_HOUSEHOLD));
  });

  it("takes a route behind Cloudflare Access without its token, and keeps the one it holds", async () => {
    const home = household();
    const ACCESS: ConnectionRoute = { ...NEW, id: "r-edge", url: "https://familyfi.example.com", kind: "own", edgeAuth: "serviceToken", edgeTokenVersion: 1 };
    const { transport } = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [ACCESS], sequence: 2_000 }) }));
    const found = await lookupRoutes(transport, home.profile, [CREDENTIAL]);
    expect(found?.profile.endpoints).toEqual([ACCESS, HOME]);
    expect(found?.edgeCredentials).toEqual([CREDENTIAL]);
    // A copy that does carry Access tokens is not the lookup service's: refused.
    const leaky = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [ACCESS], edgeCredentials: [CREDENTIAL], sequence: 2_000 }) }));
    await expect(lookupRoutes(leaky.transport, home.profile, [CREDENTIAL])).rejects.toThrow(ENGLISH.t(EDGE_CREDENTIAL_INVALID));
  });

  it("replaces an old domain with the new one, keeping only routes on the home network", async () => {
    const home = household();
    const OLD_DOMAIN: ConnectionRoute = { ...HOME, id: "r-domain", url: "https://old.example.com", trustMode: "system", spkiSha256: null, priority: 0 };
    // A new My domain route (the old one was removed), so the copy doesn't name the old one's id.
    const NEW_DOMAIN: ConnectionRoute = { ...OLD_DOMAIN, id: "r-domain-2", url: "https://new.example.com" };
    const OTHER_LAN: ConnectionRoute = { ...OLD_DOMAIN, id: "r-lan", url: "https://192.168.1.30:8443" };
    const { transport } = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW_DOMAIN], sequence: 2_000 }) }));
    const found = await lookupRoutes(transport, { ...home.profile, endpoints: [OLD_DOMAIN, OTHER_LAN, HOME] }, []);
    expect(found?.profile.endpoints).toEqual([NEW_DOMAIN, OTHER_LAN, HOME]);
  });

  it("never goes back to a list as old as the one it holds, or one with no sequence", async () => {
    const home = household();
    for (const sequence of [500, 1_000, undefined]) {
      const { transport } = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW], ...(sequence ? { sequence } : {}) }) }));
      expect(await lookupRoutes(transport, home.profile, [])).toBeNull();
    }
  });

  it("finds nothing when the household publishes none, or the service has no copy", async () => {
    const home = household();
    const { transport, calls } = network(() => json(404, { error: { code: "not_found" } }));
    expect(await lookupRoutes(transport, home.profile, [])).toBeNull();
    expect(await lookupRoutes(transport, { ...home.profile, lookup: null }, [])).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("ignores a lookup address that is not plain HTTPS", () => {
    const home = household();
    const manifest = home.signed({ instanceId: home.instanceId, endpoints: [NEW], sequence: 2_000, lookup: "http://lookup.test/v1/h/x" });
    expect(verifyManifest(manifest, home.profile.publicKeyX, home.instanceId).lookup).toBeNull();
  });
});

describe("refreshing routes", () => {
  it("holds the newest sequence it verified, even when the routes are unchanged, so a replayed copy is refused", async () => {
    const home = household();
    const reply = (endpoints: ConnectionRoute[], sequence?: number) => async <T,>() =>
      ({ endpointManifest: home.signed({ instanceId: home.instanceId, endpoints, ...(sequence ? { sequence } : {}), lookup: LOOKUP }) }) as T;
    // The household briefly moved (sequence 2_000) and came back (3_000); this phone only ever saw the
    // routes it already held, at 5_000.
    const refreshed = (await refreshRoutes(reply([OLD, HOME], 5_000), home.profile, [])).profile;
    expect(refreshed).toMatchObject({ endpoints: [OLD, HOME], sequence: 5_000, lookup: LOOKUP });
    const replay = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW], sequence: 2_000, lookup: LOOKUP }) }));
    expect(await lookupRoutes(replay.transport, refreshed, [])).toBeNull();
    // A manifest older than the one held never lowers it.
    expect((await refreshRoutes(reply([NEW, HOME], 4_000), refreshed, [])).profile).toMatchObject({ endpoints: [NEW, HOME], sequence: 5_000 });
    // An older server signs neither, and the phone keeps the sequence it held.
    const older = async <T,>() => ({ endpointManifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW] }) }) as T;
    const profile = (await refreshRoutes(older, home.profile, [])).profile;
    expect(profile).not.toHaveProperty("lookup");
    expect(profile).toMatchObject({ sequence: home.profile.sequence });
  });
});

describe("a request no route answers", () => {
  it("looks the household up once and tries the routes it found", async () => {
    let routes = [OLD];
    let lookups = 0;
    const { transport, calls } = network(() => json(500, {}), [NEW.url]);
    const request = createCompanionRequest(transport, {
      words: () => ENGLISH,
      routes: () => routes,
      edgeCredentials: () => [],
      lookUp: async () => {
        lookups += 1;
        routes = [NEW];
        return true;
      },
    });
    await expect(request("/api/v1/groups")).resolves.toEqual({ ok: true, from: NEW.url });
    expect(lookups).toBe(1);
    expect(calls.map((call) => new URL(call.url).origin)).toEqual([OLD.url, NEW.url]);
  });

  it("never looks up for a household write, which may have landed", async () => {
    let lookups = 0;
    const { transport } = network(() => json(500, {}));
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => [OLD], edgeCredentials: () => [], lookUp: async () => ++lookups > 0 });
    await expect(request("/api/v1/groups/g/unblock", { method: "POST" })).rejects.toBeInstanceOf(TransportError);
    expect(lookups).toBe(0);
  });

  it("never looks up for a refresh, which must be retried within seconds or its token reads as reused", async () => {
    let lookups = 0;
    const { transport } = network(() => json(500, {}));
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => [OLD], edgeCredentials: () => [], lookUp: async () => ++lookups > 0 });
    await expect(request("/api/v1/auth/refresh", { method: "POST", body: { refreshToken: "r" } })).rejects.toBeInstanceOf(TransportError);
    expect(lookups).toBe(0);
  });

  it("reports the routes' failure when the lookup finds nothing new", async () => {
    const { transport } = network(() => json(500, {}));
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => [OLD], edgeCredentials: () => [], lookUp: async () => false });
    await expect(request("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
  });
});

describe("a paired phone whose household moved", () => {
  function memory(): SecureStorage & { values: Map<string, string> } {
    const values = new Map<string, string>();
    return { values, get: async (key) => values.get(key) ?? null, set: async (key, value) => void values.set(key, value), delete: async (key) => void values.delete(key) };
  }

  it("finds the new address, keeps it, and asks the service at most once a minute", async () => {
    const home = household();
    const storage = memory();
    storage.values.set("connectionProfile", JSON.stringify(home.profile));
    storage.values.set("edgeCredentials", "[]");
    storage.values.set("bearerSession", JSON.stringify({ token: "bearer-1", refreshToken: "refresh-1", session: { username: "admin", kind: "recovery", expiresAt: "2099-01-01T00:00:00Z" } }));
    let published = [NEW];
    let sequence = 2_000;
    const live = [NEW.url];
    const { transport, calls } = network(() => json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: published, sequence, lookup: LOOKUP }) }), live);
    const session = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    await session.load();

    await expect(session.request("/api/v1/groups")).resolves.toEqual({ ok: true, from: NEW.url });
    expect(session.getState().profile).toMatchObject({ endpoints: [NEW, HOME], sequence: 2_000 });
    expect(JSON.parse(storage.values.get("connectionProfile")!)).toMatchObject({ endpoints: [NEW, HOME], sequence: 2_000 });
    // The bearer goes only to the household's routes, never to the lookup service.
    expect(calls.filter((call) => call.url === LOOKUP).every((call) => !call.headers.Authorization)).toBe(true);

    // It moves again at once: the phone waits out the minute before asking again.
    live.length = 0;
    published = [{ ...NEW, url: "https://newer-otter.trycloudflare.com" }];
    sequence = 3_000;
    const before = calls.filter((call) => call.url === LOOKUP).length;
    await expect(session.request("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
    expect(calls.filter((call) => call.url === LOOKUP)).toHaveLength(before);
  });

  it("says when the lookup service had nothing newer, until a route answers, but not when it couldn't be reached", async () => {
    const home = household();
    const storage = memory();
    storage.values.set("connectionProfile", JSON.stringify(home.profile));
    storage.values.set("edgeCredentials", "[]");
    storage.values.set("bearerSession", JSON.stringify({ token: "bearer-1", refreshToken: "refresh-1", session: { username: "admin", kind: "recovery", expiresAt: "2099-01-01T00:00:00Z" } }));
    let service: "same" | "down" = "down";
    let sequenceNext = 1_000;
    const live: string[] = [];
    const { transport } = network(() => {
      if (service === "down") throw new TransportError(new Error("unreachable"), ENGLISH);
      return json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [sequenceNext > 1_000 ? NEW : OLD], sequence: sequenceNext, lookup: LOOKUP }) });
    }, live);
    let now = 0;
    const realNow = Date.now;
    Date.now = () => now;
    try {
      const session = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
      await session.load();
      await expect(session.request("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
      expect(session.getState().lookedUp).toBeNull();
      service = "same";
      now += 60_000;
      await expect(session.request("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
      expect(session.getState().lookedUp).toBe("nothing");
      live.push(OLD.url);
      await session.request("/api/v1/groups");
      expect(session.getState().lookedUp).toBeNull();
      // A look that finds newer routes clears it too, even when they don't answer yet.
      live.length = 0;
      now += 60_000;
      await expect(session.request("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
      expect(session.getState().lookedUp).toBe("nothing");
      sequenceNext = 3_000;
      now += 60_000;
      await expect(session.request("/api/v1/groups")).rejects.toBeInstanceOf(TransportError);
      expect(session.getState()).toMatchObject({ lookedUp: null, profile: { sequence: 3_000 } });
    } finally {
      Date.now = realNow;
    }
  });

  /** A phone holding OLD and HOME, whose lookup waits for `release`. */
  async function waitingLookup(storage: ReturnType<typeof memory> | SecureStorage & { values: Map<string, string> }) {
    const home = household();
    storage.values.set("connectionProfile", JSON.stringify(home.profile));
    storage.values.set("edgeCredentials", "[]");
    storage.values.set("bearerSession", JSON.stringify({ token: "bearer-1", refreshToken: "refresh-1", session: { username: "admin", kind: "recovery", expiresAt: "2099-01-01T00:00:00Z" } }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let asked!: () => void;
    const lookingUp = new Promise<void>((resolve) => (asked = resolve));
    const state = { atHome: false };
    const NEWER: ConnectionRoute = { ...NEW, url: "https://newer-otter.trycloudflare.com" };
    const transport: Transport = async (request) => {
      if (request.url === LOOKUP) {
        asked();
        await gate;
        return json(200, { manifest: home.signed({ instanceId: home.instanceId, endpoints: [NEW], sequence: 2_000, lookup: LOOKUP }) });
      }
      if (state.atHome && request.url.startsWith(HOME.url)) {
        if (new URL(request.url).pathname === "/api/v1/connection") {
          return json(200, { endpointManifest: home.signed({ instanceId: home.instanceId, endpoints: [NEWER, HOME], sequence: 5_000, lookup: LOOKUP }) });
        }
        return json(200, { ok: true });
      }
      return unreachable();
    };
    const session = createCompanionSession({ words: () => ENGLISH, transport, storage, deviceName: () => "A phone" });
    await session.load();
    return { session, release, lookingUp, state, NEWER };
  }

  it("drops a lookup a refresh overtook, so it never puts back older routes", async () => {
    const storage = memory();
    const { session, release, lookingUp, state, NEWER } = await waitingLookup(storage);
    const request = session.request("/api/v1/groups").catch((error: unknown) => error);
    await lookingUp;
    // Back on home Wi-Fi while the lookup waits: a refresh gets the household's newest routes.
    state.atHome = true;
    await session.refresh();
    release();
    await request;
    expect(session.getState().profile).toMatchObject({ endpoints: [NEWER, HOME], sequence: 5_000 });
    expect(JSON.parse(storage.values.get("connectionProfile")!)).toMatchObject({ endpoints: [NEWER, HOME], sequence: 5_000 });
  });

  it("leaves nothing behind when the household is forgotten while a lookup saves", async () => {
    const base = memory();
    let hold: Promise<void> | null = null;
    let unhold!: () => void;
    const storage = {
      ...base,
      set: async (key: string, value: string) => {
        if (hold && key === "connectionProfile") await hold;
        await base.set(key, value);
      },
    };
    const { session, release, lookingUp } = await waitingLookup(storage);
    const request = session.request("/api/v1/groups").catch((error: unknown) => error);
    await lookingUp;
    hold = new Promise<void>((resolve) => (unhold = resolve));
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    // The lookup is saving its routes when the phone is unpaired.
    hold = null;
    await session.lost();
    unhold();
    await request;
    expect(session.getState().profile).toBeNull();
    expect(base.values.has("connectionProfile")).toBe(false);
  });
});
