import { createPublicKey, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as identity } from "@/app/api/v1/connection/identity/route";
import { GET as listEndpoints, POST as createEndpoint } from "@/app/api/v1/connection/endpoints/route";
import { PUT as updateEndpoint } from "@/app/api/v1/connection/endpoints/[id]/route";
import { GET as listDevices } from "@/app/api/v1/paired/devices/route";
import { POST as createPairing } from "@/app/api/v1/paired/invites/route";
import { POST as claimPairing } from "@/app/api/v1/paired/invites/[id]/claim/route";
import { GET as connection } from "@/app/api/v1/connection/route";
import { PUT as setTunnel } from "@/app/api/v1/connection/tunnel/route";
import { prisma } from "@/server/db";
import { request, type SessionAuth } from "../helpers/http";
import { issuedInvite as issuedPairing, pairingAdminAuth } from "../helpers/pairing";
import { resetDatabase } from "../helpers/db";

const TOKEN = { clientId: "0123456789abcdef0123456789abcdef.access", clientSecret: "s3cr3t-0123456789abcdef0123456789abcdef0123456789abcdef" };
const ROTATED = { clientId: TOKEN.clientId, clientSecret: "r0tated-fedcba9876543210fedcba9876543210fedcba9876543210" };

type Manifest = { instanceId: string; signedPayload: string; signature: string; endpoints: unknown[] };
type Payload = { instanceId: string; endpoints: { id: string; edgeAuth: string }[]; edgeCredentials?: { endpointId: string; version: number; clientId: string; clientSecret: string }[] };
type Route = { id: string; edgeAuth: string; edgeTokenVersion: number | null };

function json(auth: SessionAuth, method: string, body?: unknown): RequestInit & { auth: SessionAuth } {
  return { method, auth, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) };
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** A personal administrator, since no device pairs as the recovery admin. */
const adminAuth = pairingAdminAuth;

async function addRoute(auth: SessionAuth, body: Record<string, unknown>) {
  const response = await createEndpoint(request("/api/v1/connection/endpoints", json(auth, "POST", { trustMode: "system", ...body })));
  return { response, body: (await response.json()) as { endpoint: { id: string }; error?: { code: string } } };
}

async function update(auth: SessionAuth, id: string, body: Record<string, unknown>) {
  return updateEndpoint(request(`/api/v1/connection/endpoints/${id}`, json(auth, "PUT", body)), params(id));
}

/** A protected Cloudflare route, published the way the Pair Device page does it. */
async function protectedRoute(auth: SessionAuth) {
  const created = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", enabled: false, serviceToken: TOKEN });
  expect(created.response.status).toBe(201);
  const id = created.body.endpoint.id;
  expect((await setTunnel(request("/api/v1/connection/tunnel", json(auth, "PUT", { mode: "named", endpointId: id })))).status).toBe(200);
  return id;
}

async function pairPhone(auth: SessionAuth, endpointId: string, name: string, kind: Record<string, unknown> = { clientType: "app" }) {
  const issued = await createPairing(request("/api/v1/paired/invites", json(auth, "POST", { ...kind, endpointId, displayName: name })));
  const pairing = await issuedPairing(issued);
  const claim = await claimPairing(
    request(`/api/v1/paired/invites/${pairing.id}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: pairing.token, deviceName: name }) }),
    params(pairing.id),
  );
  expect(claim.status).toBe(200);
  const body = (await claim.json()) as { device: { id: string }; token: string; connection: { manifest: Manifest } };
  // Pairing signs the phone in: its bearer comes with the claim.
  const claimed = { device: body.device, manifest: body.connection.manifest };
  const bearer: SessionAuth = { cookie: "", csrf: "", token: body.token };
  return { payload: pairing.payload, claimed, bearer };
}

async function verifiedPayload(manifest: Manifest): Promise<Payload> {
  const { publicKey } = (await (await identity()).json()) as { publicKey: Record<string, string> };
  const bytes = Buffer.from(manifest.signedPayload, "base64url");
  expect(verify(null, bytes, createPublicKey({ key: publicKey, format: "jwk" }), Buffer.from(manifest.signature, "base64url"))).toBe(true);
  return JSON.parse(bytes.toString("utf8")) as Payload;
}

async function manifestFor(auth: SessionAuth) {
  const response = await connection(request("/api/v1/connection", { auth }));
  expect(response.status).toBe(200);
  const body = (await response.json()) as { endpointManifest: Manifest };
  return { raw: JSON.stringify(body), payload: await verifiedPayload(body.endpointManifest) };
}

/** The route as administrators see it: whether Access guards it, and its token version — never the token. */
async function route(auth: SessionAuth, id: string) {
  const listed = (await (await listEndpoints(request("/api/v1/connection/endpoints", { auth }))).json()) as { endpoints: Route[] };
  return { raw: JSON.stringify(listed), route: listed.endpoints.find((item) => item.id === id)! };
}

/** The token version each device was last handed for a route, by device name. */
async function held(auth: SessionAuth, endpointId: string) {
  const listed = (await (await listDevices(request("/api/v1/paired/devices", { auth }))).json()) as {
    devices: { displayName: string; edgeTokens: { endpointId: string; version: number }[] }[];
  };
  return Object.fromEntries(listed.devices.map((device) => [device.displayName, device.edgeTokens.find((token) => token.endpointId === endpointId)?.version ?? null]));
}

describe("Cloudflare Access service tokens", () => {
  let logged: string[];

  beforeEach(async () => {
    await resetDatabase();
    logged = [];
    for (const method of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
      });
    }
  });

  afterEach(() => {
    // Nothing FamilyFi logs may carry the secret, whatever path it took.
    expect(logged.join("\n")).not.toContain(TOKEN.clientSecret);
    expect(logged.join("\n")).not.toContain(ROTATED.clientSecret);
    vi.restoreAllMocks();
  });

  it("stores the token encrypted and never echoes it to an administrator", async () => {
    const auth = await adminAuth();
    const created = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", serviceToken: TOKEN });
    expect(created.response.status).toBe(201);
    expect(JSON.stringify(created.body)).not.toContain(TOKEN.clientSecret);
    expect(JSON.stringify(created.body)).not.toContain(TOKEN.clientId);

    const row = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id: created.body.endpoint.id } });
    expect(row).toMatchObject({ edgeAuth: "serviceToken", edgeTokenVersion: 1, edgeTokenRotatedAt: null });
    expect(Buffer.from(row.edgeTokenCiphertext!).toString("utf8")).not.toContain(TOKEN.clientSecret);

    const listed = await route(auth, row.id);
    expect(listed.raw).not.toContain(TOKEN.clientSecret);
    expect(listed.raw).not.toContain(TOKEN.clientId);
    expect(listed.route).toMatchObject({ edgeAuth: "serviceToken", edgeTokenVersion: 1 });

    const publicIdentity = JSON.stringify(await (await identity()).json());
    expect(publicIdentity).not.toContain(TOKEN.clientSecret);
  });

  it("puts only a household-run Cloudflare Tunnel behind Access", async () => {
    const auth = await adminAuth();
    for (const transport of ["lan", "tailscale"]) {
      const refused = await addRoute(auth, { url: `https://${transport}.example.com`, transport, serviceToken: TOKEN });
      expect(refused.response.status).toBe(409);
      expect(refused.body.error?.code).toBe("access_unsupported");
    }
    const managed = await prisma().connectionEndpoint.create({ data: { url: "https://demo.trycloudflare.com", kind: "quick", transport: "cloudflare", trustMode: "system", enabled: false } });
    expect(((await (await update(auth, managed.id, { serviceToken: TOKEN })).json()) as { error: { code: string } }).error.code).toBe("managed_route");

    // A protected route can't quietly become another transport with the token still on it.
    const id = (await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", serviceToken: TOKEN })).body.endpoint.id;
    const moved = await update(auth, id, { transport: "tailscale" });
    expect(moved.status).toBe(409);

    // Nor can Access be asked for without a token, or with a token that can't be a header.
    expect((await addRoute(auth, { url: "https://bare.example.com", transport: "cloudflare", edgeAuth: "serviceToken" })).response.status).toBe(400);
    expect((await addRoute(auth, { url: "https://spaced.example.com", transport: "cloudflare", serviceToken: { clientId: "a b", clientSecret: "c" } })).response.status).toBe(400);
    expect((await addRoute(auth, { url: "https://split.example.com", transport: "cloudflare", serviceToken: { clientId: "a", clientSecret: "c\r\nx-evil: 1" } })).response.status).toBe(400);
    expect((await addRoute(auth, { url: "https://both.example.com", transport: "cloudflare", edgeAuth: "none", serviceToken: TOKEN })).response.status).toBe(400);
  });

  it("hands the token to a child's phone (FamilyFi Me) as to any phone", async () => {
    const auth = await adminAuth();
    const id = await protectedRoute(auth);
    const group = await prisma().group.create({ data: { kind: "family", name: "Emma" } });
    const { payload, claimed, bearer } = await pairPhone(auth, id, "Emma's iPhone", { clientType: "me", personId: group.id });
    expect(payload).toMatchObject({ clientType: "me", access: TOKEN });
    expect((await verifiedPayload(claimed.manifest)).edgeCredentials).toEqual([{ endpointId: id, version: 1, ...TOKEN }]);
    expect((await manifestFor(bearer)).payload.edgeCredentials).toEqual([{ endpointId: id, version: 1, ...TOKEN }]);
  });

  it("hands the token to a pairing phone in the pairing code and the claim, and to a paired device's manifest only", async () => {
    const auth = await adminAuth();
    const id = await protectedRoute(auth);
    const { payload, claimed, bearer } = await pairPhone(auth, id, "Kitchen iPhone");

    // Only what pairing needs: no route id, version or instance id — the signed manifest carries those.
    expect(payload).toEqual({ version: 1, clientType: "app", url: "https://familyfi.example.com", code: expect.any(String), fingerprint: expect.any(String), access: TOKEN });

    // The route says Access guards it; only the signed payload carries the token.
    expect(claimed.manifest.endpoints).toEqual([expect.objectContaining({ id, edgeAuth: "serviceToken", edgeTokenVersion: 1 })]);
    expect(JSON.stringify(claimed.manifest.endpoints)).not.toContain(TOKEN.clientSecret);
    const fromClaim = await verifiedPayload(claimed.manifest);
    expect(fromClaim.endpoints).toEqual([expect.objectContaining({ id, edgeAuth: "serviceToken" })]);
    expect(fromClaim.edgeCredentials).toEqual([{ endpointId: id, version: 1, ...TOKEN }]);

    const phone = await manifestFor(bearer);
    expect(phone.payload.edgeCredentials).toEqual([{ endpointId: id, version: 1, ...TOKEN }]);

    // A browser session — even an administrator's — never gets it.
    const browser = await manifestFor(auth);
    expect(browser.payload.edgeCredentials).toBeUndefined();
    expect(browser.payload.endpoints).toEqual([expect.objectContaining({ id, edgeAuth: "serviceToken" })]);
    expect(browser.raw).not.toContain(TOKEN.clientSecret);
    expect(Buffer.from(JSON.parse(browser.raw).endpointManifest.signedPayload, "base64url").toString()).not.toContain(TOKEN.clientSecret);
  });

  it("records which token version each device was handed, so a rotation can be followed", async () => {
    const auth = await adminAuth();
    const id = await protectedRoute(auth);
    const kitchen = await pairPhone(auth, id, "Kitchen iPhone");
    await pairPhone(auth, id, "Bedroom iPhone");
    expect(await held(auth, id)).toEqual({ "Kitchen iPhone": 1, "Bedroom iPhone": 1 });

    // Saving the same token again is not a rotation.
    expect((await update(auth, id, { serviceToken: TOKEN })).status).toBe(200);
    expect((await route(auth, id)).route.edgeTokenVersion).toBe(1);

    expect((await update(auth, id, { serviceToken: ROTATED })).status).toBe(200);
    expect((await route(auth, id)).route.edgeTokenVersion).toBe(2);
    expect(await held(auth, id)).toEqual({ "Kitchen iPhone": 1, "Bedroom iPhone": 1 });

    const picked = await manifestFor(kitchen.bearer);
    expect(picked.payload.edgeCredentials).toEqual([{ endpointId: id, version: 2, ...ROTATED }]);
    expect(await held(auth, id)).toEqual({ "Kitchen iPhone": 2, "Bedroom iPhone": 1 });
    const devices = JSON.stringify(await (await listDevices(request("/api/v1/paired/devices", { auth }))).json());
    expect(devices).not.toContain(ROTATED.clientSecret);
  });

  it("keeps the token when an edit leaves it out, and forgets it when Access is turned off", async () => {
    const auth = await adminAuth();
    const id = await protectedRoute(auth);
    await pairPhone(auth, id, "Kitchen iPhone");

    expect((await update(auth, id, { url: "https://home.example.com", edgeAuth: "serviceToken" })).status).toBe(200);
    expect((await route(auth, id)).route).toMatchObject({ edgeAuth: "serviceToken", edgeTokenVersion: 1 });

    expect((await update(auth, id, { edgeAuth: "none" })).status).toBe(200);
    const row = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ edgeAuth: "none", edgeTokenCiphertext: null, edgeTokenIv: null, edgeTokenAuthTag: null });
    expect(await prisma().deviceEdgeToken.count({ where: { endpointId: id } })).toBe(0);
    expect((await route(auth, id)).route).toMatchObject({ edgeAuth: "none", edgeTokenVersion: null });

    // Turning it back on never reuses a version a phone already saw.
    expect((await update(auth, id, { serviceToken: ROTATED })).status).toBe(200);
    expect((await route(auth, id)).route.edgeTokenVersion).toBe(2);
  });

  it("leaves an unprotected Cloudflare Tunnel route exactly as before", async () => {
    const auth = await adminAuth();
    const created = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", enabled: false });
    const id = created.body.endpoint.id;
    expect((await setTunnel(request("/api/v1/connection/tunnel", json(auth, "PUT", { mode: "named", endpointId: id })))).status).toBe(200);
    const { payload, claimed, bearer } = await pairPhone(auth, id, "Kitchen iPhone");
    expect(Object.keys(payload).sort()).toEqual(["clientType", "code", "fingerprint", "url", "version"]);
    expect((await verifiedPayload(claimed.manifest)).edgeCredentials).toEqual([]);
    const phone = await manifestFor(bearer);
    expect(phone.payload.endpoints).toEqual([expect.objectContaining({ id, edgeAuth: "none" })]);
    expect(await prisma().deviceEdgeToken.count()).toBe(0);
  });

  it("never hands the token to an agent, in its pairing code or its claim", async () => {
    const auth = await adminAuth();
    await protectedRoute(auth);
    const pairing = await issuedPairing(await createPairing(request("/api/v1/paired/invites", json(auth, "POST", { clientType: "agent", displayName: "Agent", scope: "agent:full" }))));
    expect(pairing.payload).not.toHaveProperty("access");
    const claim = await claimPairing(
      request(`/api/v1/paired/invites/${pairing.id}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: pairing.token, deviceName: "Agent" }) }),
      params(pairing.id),
    );
    expect(claim.status).toBe(200);
    const text = await claim.text();
    expect(text).not.toContain(TOKEN.clientSecret);
    expect(text).not.toContain("edgeCredentials");
    const { token } = JSON.parse(text) as { token: string };
    expect((await connection(request("/api/v1/connection", { auth: { cookie: "", csrf: "", token } }))).status).toBe(403);
  });

  describe("letting assistants in", () => {
    const ASSISTANT = { url: "https://mcp.example.com", teamDomain: "household", aud: "AB".repeat(32) };

    it("keeps an own Cloudflare route's assistant address for administrators, normalised", async () => {
      const auth = await adminAuth();
      const created = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", serviceToken: TOKEN, assistant: ASSISTANT });
      expect(created.response.status).toBe(201);
      const expected = { url: "https://mcp.example.com", teamDomain: "household.cloudflareaccess.com", aud: "ab".repeat(32) };
      expect(created.body.endpoint).toMatchObject({ assistant: expected });
      const id = created.body.endpoint.id;
      expect((await route(auth, id)).route).toMatchObject({ assistant: expected });

      // Leaving it out keeps it; null clears it.
      expect((await update(auth, id, { priority: 3 })).status).toBe(200);
      expect((await route(auth, id)).route).toMatchObject({ assistant: expected });
      expect((await update(auth, id, { assistant: null })).status).toBe(200);
      expect((await route(auth, id)).route).not.toHaveProperty("assistant");

      // Turning Access off lets assistants out with it.
      expect((await update(auth, id, { assistant: ASSISTANT })).status).toBe(200);
      expect((await update(auth, id, { edgeAuth: "none" })).status).toBe(200);
      expect((await route(auth, id)).route).not.toHaveProperty("assistant");
      expect(await prisma().connectionEndpoint.findUniqueOrThrow({ where: { id } })).toMatchObject({ assistantUrl: null, cloudflareAccessTeamDomain: null, cloudflareAccessAud: null });
    });

    it("refuses an assistant address on any other route, or one that is not an https hostname of its own", async () => {
      const auth = await adminAuth();
      for (const transport of ["lan", "tailscale"]) {
        const refused = await addRoute(auth, { url: `https://${transport}.example.com`, transport, assistant: ASSISTANT });
        expect(refused.response.status).toBe(409);
        expect(refused.body.error?.code).toBe("access_unsupported");
      }
      const bad = [
        { ...ASSISTANT, url: "http://mcp.example.com" },
        { ...ASSISTANT, url: "https://mcp.example.com/api/v1/mcp" },
        { ...ASSISTANT, url: "https://familyfi.example.com" },
        { ...ASSISTANT, teamDomain: "evil.example.com" },
        { ...ASSISTANT, aud: "not-a-tag" },
      ];
      for (const [index, assistant] of bad.entries()) {
        const refused = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", assistant, priority: index });
        expect(refused.response.status).toBe(400);
      }
      // Assistants come in beside Access, never instead of it.
      const unprotected = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", assistant: ASSISTANT });
      expect(unprotected.response.status).toBe(400);
      expect(unprotected.body.error?.code).toBe("invalid_request");
      // Switching the route away from Cloudflare while assistants are let in is refused too.
      const created = await addRoute(auth, { url: "https://familyfi.example.com", transport: "cloudflare", serviceToken: TOKEN, assistant: ASSISTANT });
      expect((await update(auth, created.body.endpoint.id, { transport: "lan" })).status).toBe(409);
    });

    it("revokes the agents linked through a team once no route lets assistants in through it", async () => {
      const auth = await adminAuth();
      const id = await protectedRoute(auth);
      const link = async (subject: string) => {
        const agent = await prisma().pairedDevice.create({ data: { displayName: subject, clientType: "agent", scope: "agent:rulesOnly" } });
        const sealed = { refreshTokenCiphertext: new Uint8Array([1]), refreshTokenIv: new Uint8Array([1]), refreshTokenAuthTag: new Uint8Array([1]) };
        await prisma().cloudflareAccessIdentity.create({ data: { teamDomain: "household.cloudflareaccess.com", subject, deviceId: agent.id, ...sealed } });
        return agent.id;
      };
      const revoked = async (deviceId: string) => (await prisma().pairedDevice.findUniqueOrThrow({ where: { id: deviceId } })).revokedAt !== null;

      expect((await update(auth, id, { assistant: ASSISTANT })).status).toBe(200);
      const first = await link("person-1");
      // A new AUD tag on the same team keeps every link.
      expect((await update(auth, id, { assistant: { ...ASSISTANT, aud: "cd".repeat(32) } })).status).toBe(200);
      expect(await revoked(first)).toBe(false);
      // A new team domain ends them: nothing signed in through the old team can reach them now.
      expect((await update(auth, id, { assistant: { ...ASSISTANT, teamDomain: "other" } })).status).toBe(200);
      expect(await revoked(first)).toBe(true);
      expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);

      // Clearing it, or turning Access off, ends them too.
      expect((await update(auth, id, { assistant: ASSISTANT })).status).toBe(200);
      const second = await link("person-2");
      expect((await update(auth, id, { assistant: null })).status).toBe(200);
      expect(await revoked(second)).toBe(true);
      expect((await update(auth, id, { assistant: ASSISTANT })).status).toBe(200);
      const third = await link("person-3");
      expect((await update(auth, id, { edgeAuth: "none" })).status).toBe(200);
      expect(await revoked(third)).toBe(true);
    });

    it("never puts the assistant address in a phone's pairing claim or manifest", async () => {
      const auth = await adminAuth();
      const id = await protectedRoute(auth);
      expect((await update(auth, id, { assistant: ASSISTANT })).status).toBe(200);
      const { payload, claimed, bearer } = await pairPhone(auth, id, "Kitchen iPhone");
      for (const text of [JSON.stringify(payload), JSON.stringify(claimed), JSON.stringify(await verifiedPayload(claimed.manifest)), (await manifestFor(bearer)).raw]) {
        expect(text).not.toContain("mcp.example.com");
        expect(text).not.toContain("cloudflareaccess.com");
      }
    });
  });
});
