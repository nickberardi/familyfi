import { createHash, createPublicKey, verify } from "node:crypto";
import { ConnectionTransport } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as identity } from "@/app/api/v1/connection/identity/route";
import { GET as getHousehold, PUT as putHousehold } from "@/app/api/v1/settings/household/route";
import { verifyManifest } from "@/lib/companion-trust";
import { ensureConnectionIdentity, instanceFingerprint, signedEndpointManifest } from "@/server/connection";
import { prisma } from "@/server/db";
import { createLookupPublisher, REPUBLISH_AFTER_MS, setLookupPublisherForTests, setRouteLookup } from "@/server/lookup";
import { resetDatabase } from "../helpers/db";
import { request } from "../helpers/http";
import { pairingAdminAuth } from "../helpers/pairing";

type Sent = { url: string; method: string; headers: Record<string, string>; body: string };

/** A stand-in lookup service: records each request and answers with the next queued status. */
function fakeService() {
  const sent: Sent[] = [];
  const statuses: number[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(input), method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers).entries()), body: String(init?.body ?? "") });
    return new Response(null, { status: statuses.shift() ?? 204 });
  }) as typeof fetch;
  return { fetchImpl, sent, statuses };
}

const BASE = "https://lookup.test";

/** Whether the household's key signed this request, as the lookup service checks it. */
function signedByHousehold(request: Sent, publicKey: string): boolean {
  const path = new URL(request.url).pathname;
  const bodyHash = createHash("sha256").update(request.body).digest("base64url");
  const message = `${request.method}\n${path}\n${request.headers["x-familyfi-timestamp"]}\n${bodyHash}`;
  return verify(null, Buffer.from(message), createPublicKey({ key: JSON.parse(publicKey), format: "jwk" }), Buffer.from(request.headers["x-familyfi-signature"]!, "base64url"));
}

function decoded(signedPayload: string) {
  return JSON.parse(Buffer.from(signedPayload, "base64url").toString("utf8")) as Record<string, unknown>;
}

describe("the lookup service publisher", () => {
  const previousMode = process.env.FAMILYFI_MODE;
  const previousUrl = process.env.FAMILYFI_LOOKUP_URL;
  let now: Date;
  let service: ReturnType<typeof fakeService>;
  let publisher: ReturnType<typeof createLookupPublisher>;

  beforeEach(async () => {
    await resetDatabase();
    process.env.FAMILYFI_LOOKUP_URL = BASE;
    now = new Date();
    service = fakeService();
    publisher = createLookupPublisher({ fetchImpl: service.fetchImpl, now: () => now, baseUrl: () => BASE });
    setLookupPublisherForTests(publisher);
  });

  afterEach(() => {
    setLookupPublisherForTests(null);
    if (previousMode === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previousMode;
    if (previousUrl === undefined) delete process.env.FAMILYFI_LOOKUP_URL;
    else process.env.FAMILYFI_LOOKUP_URL = previousUrl;
  });

  it("gives the household a private lookup id, apart from what anyone can read about it", async () => {
    const household = await ensureConnectionIdentity();
    expect(household.lookupId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(household.lookupId).not.toBe(household.instanceId);
    expect(household.lookupId).not.toBe(instanceFingerprint(household.instancePublicKey!));
    expect(JSON.stringify(await (await identity()).json())).not.toContain(household.lookupId!);
  });

  it("publishes the routes Remote access publishes, signed by the household, without home-network routes or Access tokens", async () => {
    const household = await ensureConnectionIdentity();
    await prisma().connectionEndpoint.create({ data: { url: "https://brave-otter.trycloudflare.com", kind: "quick", transport: ConnectionTransport.cloudflare, enabled: true } });
    await prisma().connectionEndpoint.create({ data: { url: "https://192.168.1.20:7003", transport: ConnectionTransport.lan, trustMode: "pinned", spkiSha256: "a".repeat(43), enabled: true } });

    await publisher.flush();
    expect(service.sent).toHaveLength(1);
    const [put] = service.sent;
    expect(put).toMatchObject({ url: `${BASE}/v1/h/${household.lookupId}`, method: "PUT" });
    expect(signedByHousehold(put!, household.instancePublicKey!)).toBe(true);

    const body = JSON.parse(put!.body) as { instanceId: string; publicKey: { x: string }; sequence: number; manifest: { signedPayload: string; signature: string } };
    expect(body.instanceId).toBe(household.instanceId);
    expect(body.publicKey).toEqual(JSON.parse(household.instancePublicKey!));
    // What a phone reads there: checked against the key it saved when it paired.
    const manifest = verifyManifest(body.manifest, body.publicKey.x, household.instanceId!);
    expect(manifest.endpoints.map((route) => route.url)).toEqual(["https://brave-otter.trycloudflare.com"]);
    expect(manifest.edgeCredentials).toEqual([]);
    const payload = decoded(body.manifest.signedPayload);
    expect(payload).toMatchObject({ sequence: body.sequence, lookup: `${BASE}/v1/h/${household.lookupId}` });
    expect(payload).not.toHaveProperty("edgeCredentials");
  });

  it("publishes a My domain route, which is a lan route, but no other route on the home network", async () => {
    const household = await ensureConnectionIdentity();
    const domain = await prisma().connectionEndpoint.create({ data: { url: "https://familyfi.example.com", kind: "own", transport: ConnectionTransport.lan, enabled: true } });
    await prisma().connectionEndpoint.create({ data: { url: "https://192.168.1.30:8443", kind: "own", transport: ConnectionTransport.lan, enabled: true } });
    await prisma().household.update({ where: { id: household.id }, data: { remoteEndpointId: domain.id } });
    const manifest = verifyManifest(await signedEndpointManifest({ published: true }), JSON.parse(household.instancePublicKey!).x, household.instanceId!);
    expect(manifest.endpoints.map((route) => route.url)).toEqual(["https://familyfi.example.com"]);

    // A My domain route on a private address is no use away from home, and stays home.
    await prisma().connectionEndpoint.update({ where: { id: domain.id }, data: { url: "https://familyfi.local" } });
    const kept = verifyManifest(await signedEndpointManifest({ published: true }), JSON.parse(household.instancePublicKey!).x, household.instanceId!);
    expect(kept.endpoints).toEqual([]);
  });

  it("signs a newer sequence into every manifest a phone gets, and where to look the household up", async () => {
    const household = await ensureConnectionIdentity();
    const first = decoded((await signedEndpointManifest()).signedPayload);
    now = new Date(Date.now() + 5);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = decoded((await signedEndpointManifest({ deviceId: null })).signedPayload);
    expect(second.sequence as number).toBeGreaterThan(first.sequence as number);
    expect(second).toMatchObject({ lookup: `${BASE}/v1/h/${household.lookupId}` });
  });

  it("sends again only when the routes change, or once a day to keep the copy", async () => {
    const route = await prisma().connectionEndpoint.create({ data: { url: "https://one.trycloudflare.com", kind: "quick", transport: ConnectionTransport.cloudflare, enabled: true } });
    await publisher.flush();
    await publisher.flush();
    expect(service.sent).toHaveLength(1);

    await prisma().connectionEndpoint.update({ where: { id: route.id }, data: { url: "https://two.trycloudflare.com" } });
    await publisher.flush();
    expect(service.sent).toHaveLength(2);

    now = new Date(now.getTime() + REPUBLISH_AFTER_MS);
    await publisher.flush();
    expect(service.sent).toHaveLength(3);
  });

  it("tries again after the service fails", async () => {
    service.statuses.push(503);
    await publisher.flush();
    await publisher.flush();
    expect(service.sent.map((request) => request.method)).toEqual(["PUT", "PUT"]);
    await publisher.flush();
    expect(service.sent).toHaveLength(2);
  });

  it("takes the service already holding a newer copy as done, not as a failure to retry", async () => {
    service.statuses.push(409);
    await publisher.flush();
    await publisher.flush();
    expect(service.sent).toHaveLength(1);
  });

  it("sends nothing until it is started, and nothing in demo mode", async () => {
    publisher.wake();
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    expect(service.sent).toHaveLength(0);

    process.env.FAMILYFI_MODE = "demo";
    await publisher.flush();
    expect(service.sent).toHaveLength(0);
  });

  it("takes the copy down when the household turns it off, and uses a new id when it is turned on again", async () => {
    const before = await ensureConnectionIdentity();
    publisher.start();
    await publisher.flush();
    expect(service.sent).toHaveLength(1);

    await setRouteLookup(false);
    const off = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(off).toMatchObject({ routeLookupEnabled: false, lookupId: null });
    const removed = service.sent[1]!;
    expect(removed).toMatchObject({ method: "DELETE", url: `${BASE}/v1/h/${before.lookupId}` });
    expect(signedByHousehold(removed, before.instancePublicKey!)).toBe(true);
    // Phones are no longer told where to look, and nothing more is sent.
    expect(decoded((await signedEndpointManifest()).signedPayload)).not.toHaveProperty("lookup");
    await publisher.flush();
    expect(service.sent).toHaveLength(2);

    await setRouteLookup(true);
    const on = await prisma().household.findUniqueOrThrow({ where: { id: "default" } });
    expect(on.lookupId).toBeTruthy();
    expect(on.lookupId).not.toBe(before.lookupId);
    await publisher.flush();
    expect(service.sent[2]).toMatchObject({ method: "PUT", url: `${BASE}/v1/h/${on.lookupId}` });
  });

  it("takes the copy down after a publish already under way, so turning it off is the last word", async () => {
    await ensureConnectionIdentity();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    const slow = (async (input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") await gate;
      order.push(method);
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    publisher = createLookupPublisher({ fetchImpl: slow, now: () => now, baseUrl: () => BASE });
    setLookupPublisherForTests(publisher);
    publisher.start();
    // The publish has read the household and is waiting on the service when it is turned off.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const off = setRouteLookup(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    await off;
    expect(order).toEqual(["PUT", "DELETE"]);
  });

  it("is on by default, and an administrator turns it off and on in household settings", async () => {
    const auth = await pairingAdminAuth();
    const read = async () => ((await (await getHousehold(request("/api/v1/settings/household", { auth }))).json()) as { household: { routeLookup: boolean } }).household;
    expect(await read()).toMatchObject({ routeLookup: true });
    const put = (routeLookup: boolean) =>
      putHousehold(request("/api/v1/settings/household", { method: "PUT", auth, headers: { "content-type": "application/json" }, body: JSON.stringify({ routeLookup }) }));
    const off = await put(false);
    expect(off.status).toBe(200);
    expect(((await off.json()) as { household: { routeLookup: boolean } }).household).toMatchObject({ routeLookup: false });
    expect(await read()).toMatchObject({ routeLookup: false });
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).lookupId).toBeNull();
    expect((await put(true)).status).toBe(200);
    expect(await read()).toMatchObject({ routeLookup: true });
  });
});
