import { beforeEach, describe, expect, it } from "vitest";
import { GET as getAssistant, PUT as putAssistant } from "@/app/api/v1/connection/assistant/route";
import { POST as createEndpoint } from "@/app/api/v1/connection/endpoints/route";
import { PUT as updateEndpoint } from "@/app/api/v1/connection/endpoints/[id]/route";
import { POST as mcp } from "@/app/api/v1/mcp/route";
import { POST as oauthToken } from "@/app/api/v1/oauth/token/route";
import { GET as authorizePage, POST as authorizeSubmit } from "@/app/api/v1/oauth/authorize/route";
import { POST as oauthRegister } from "@/app/api/v1/oauth/register/route";
import { noteAssistantReached, resetAssistantReachedForTests } from "@/server/assistant-access";
import { prisma } from "@/server/db";
import { request, type SessionAuth } from "../helpers/http";
import { resetDatabase } from "../helpers/db";
import { pairingAdminAuth } from "../helpers/pairing";

type Access = { mode: string; url: string | null; teamDomain: string | null; aud: string | null; reachedAt: string | null };

const CLOUDFLARE = { mode: "cloudflare", url: "https://mcp.example.com/", teamDomain: "household", aud: "AB".repeat(32) };

async function read(auth: SessionAuth): Promise<Access> {
  const response = await getAssistant(request("/api/v1/connection/assistant", { auth }));
  expect(response.status).toBe(200);
  return ((await response.json()) as { assistant: Access }).assistant;
}

async function save(auth: SessionAuth, body: Record<string, unknown>) {
  const response = await putAssistant(request("/api/v1/connection/assistant", { method: "PUT", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as { assistant: Access; error?: { code: string; message: string } } };
}

async function addRoute(auth: SessionAuth, url: string) {
  const response = await createEndpoint(
    request("/api/v1/connection/endpoints", { method: "POST", auth, headers: { "content-type": "application/json" }, body: JSON.stringify({ url, transport: "lan", trustMode: "system" }) }),
  );
  return { status: response.status, body: (await response.json()) as { error?: { code: string } } };
}

describe("Remote access for AI assistants", () => {
  let auth: SessionAuth;

  beforeEach(async () => {
    await resetDatabase();
    resetAssistantReachedForTests();
    auth = await pairingAdminAuth();
  });

  it("uses the devices' route until another choice is saved, and keeps an address across Off and back", async () => {
    expect(await read(auth)).toEqual({ mode: "devices", url: null, teamDomain: null, aud: null, reachedAt: null });

    const saved = await save(auth, CLOUDFLARE);
    expect(saved.status).toBe(200);
    // Normalised: an origin, the full team domain, a lower-case AUD tag.
    const expected = { mode: "cloudflare", url: "https://mcp.example.com", teamDomain: "household.cloudflareaccess.com", aud: "ab".repeat(32), reachedAt: null };
    expect(saved.body.assistant).toEqual(expected);
    expect(await read(auth)).toEqual(expected);

    expect((await save(auth, { mode: "off" })).body.assistant).toEqual({ ...expected, mode: "off" });
    expect((await save(auth, { mode: "myDomain", url: "https://agents.example.com" })).body.assistant).toMatchObject({ mode: "myDomain", url: "https://agents.example.com", teamDomain: "household.cloudflareaccess.com" });
  });

  it("ignores the assistant a route used to carry, from a client built before it moved to Pair Agent", async () => {
    const assistant = { url: "https://mcp.example.com", teamDomain: "household", aud: "ab".repeat(32) };
    const json = { "content-type": "application/json" };
    const created = await createEndpoint(
      request("/api/v1/connection/endpoints", { method: "POST", auth, headers: json, body: JSON.stringify({ url: "https://home.example.com", transport: "lan", trustMode: "system", assistant }) }),
    );
    expect(created.status).toBe(201);
    const { endpoint } = (await created.json()) as { endpoint: { id: string } };
    const updated = await updateEndpoint(
      request(`/api/v1/connection/endpoints/${endpoint.id}`, { method: "PUT", auth, headers: json, body: JSON.stringify({ priority: 3, assistant: null }) }),
      { params: Promise.resolve({ id: endpoint.id }) },
    );
    expect(updated.status).toBe(200);
    expect((await read(auth)).mode).toBe("devices");
  });

  it("refuses an address that is not an https hostname of its own, and Access settings that are not Cloudflare's", async () => {
    expect((await addRoute(auth, "https://home.example.com")).status).toBe(201);
    const bad = [
      { mode: "myDomain" },
      { mode: "myDomain", url: "http://agents.example.com" },
      { mode: "myDomain", url: "https://agents.example.com/api/v1/mcp" },
      { mode: "myDomain", url: "https://home.example.com" },
      { ...CLOUDFLARE, teamDomain: "evil.example.com" },
      { ...CLOUDFLARE, aud: "not-a-tag" },
      { mode: "cloudflare", url: CLOUDFLARE.url },
    ];
    for (const body of bad) {
      const refused = await save(auth, body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(refused.body.error?.code).toBe("invalid_request");
    }
    expect((await save(auth, { mode: "everywhere" })).status).toBe(400);
    expect((await read(auth)).mode).toBe("devices");

    // Nor may a route the household runs take the assistants' hostname: the port tells them apart by it.
    expect((await save(auth, CLOUDFLARE)).status).toBe(200);
    const taken = await addRoute(auth, "https://mcp.example.com");
    expect(taken.status).toBe(400);
    expect(taken.body.error?.code).toBe("invalid_endpoint");
  });

  it("revokes the agents linked through a team once assistants are no longer signed in through it", async () => {
    const link = async (subject: string) => {
      const agent = await prisma().pairedDevice.create({ data: { displayName: subject, clientType: "agent", scope: "agent:rulesOnly" } });
      const sealed = { refreshTokenCiphertext: new Uint8Array([1]), refreshTokenIv: new Uint8Array([1]), refreshTokenAuthTag: new Uint8Array([1]) };
      await prisma().cloudflareAccessIdentity.create({ data: { teamDomain: "household.cloudflareaccess.com", subject, deviceId: agent.id, ...sealed } });
      return agent.id;
    };
    const revoked = async (deviceId: string) => (await prisma().pairedDevice.findUniqueOrThrow({ where: { id: deviceId } })).revokedAt !== null;

    expect((await save(auth, CLOUDFLARE)).status).toBe(200);
    const first = await link("person-1");
    // A new AUD tag or address on the same team keeps every link.
    expect((await save(auth, { ...CLOUDFLARE, aud: "cd".repeat(32) })).status).toBe(200);
    expect((await save(auth, { ...CLOUDFLARE, url: "https://assistants.example.com" })).status).toBe(200);
    expect(await revoked(first)).toBe(false);
    // A new team domain ends them: nothing signed in through the old team can reach them now.
    expect((await save(auth, { ...CLOUDFLARE, teamDomain: "other" })).status).toBe(200);
    expect(await revoked(first)).toBe(true);
    expect(await prisma().cloudflareAccessIdentity.count()).toBe(0);

    // Leaving Cloudflare Access ends them too, whichever choice replaces it.
    for (const next of [{ mode: "devices" }, { mode: "off" }, { mode: "myDomain", url: "https://agents.example.com" }]) {
      expect((await save(auth, CLOUDFLARE)).status).toBe(200);
      const agent = await link(`person-${next.mode}`);
      expect((await save(auth, next)).status).toBe(200);
      expect(await revoked(agent)).toBe(true);
    }
  });

  it("says when an assistant last reached FamilyFi, and forgets it when the address changes", async () => {
    expect((await save(auth, { mode: "myDomain", url: "https://agents.example.com" })).status).toBe(200);
    const now = Date.now();
    await noteAssistantReached(now);
    expect((await read(auth)).reachedAt).toBe(new Date(now).toISOString());
    // Written at most once a minute.
    await noteAssistantReached(now + 1_000);
    expect((await read(auth)).reachedAt).toBe(new Date(now).toISOString());

    // Saving the same address keeps it; another address starts over.
    expect((await save(auth, { mode: "myDomain", url: "https://agents.example.com" })).body.assistant.reachedAt).toBe(new Date(now).toISOString());
    expect((await save(auth, { mode: "myDomain", url: "https://other.example.com" })).body.assistant.reachedAt).toBeNull();
  });

  it("answers assistants from outside only where the choice says they come in", async () => {
    // As the phone gateway forwards a call: through a tunnel, and marked at an assistant's own address.
    const outside = (mark?: string) => ({ "x-familyfi-via": "tunnel", ...(mark ? { "x-familyfi-assistant": mark } : {}) });
    const call = async (mark?: string) => {
      const listed = await mcp(new Request("https://home.example.com/api/v1/mcp", { method: "POST", headers: { ...outside(mark), "content-type": "application/json" }, body: "{}" }));
      const signIn = await oauthToken(new Request("https://home.example.com/api/v1/oauth/token", { method: "POST", headers: { ...outside(mark), "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token" }));
      const refused = async (response: Response) => response.status === 403 && ((await response.json()) as { error: { code: string } }).error.code === "assistant_access_refused";
      return [await refused(listed), await refused(signIn)];
    };
    // Same as devices: the devices' route.
    expect(await call()).toEqual([false, false]);
    // Off: nowhere from outside; at home it is never refused.
    expect((await save(auth, { mode: "off" })).status).toBe(200);
    expect(await call()).toEqual([true, true]);
    expect((await mcp(new Request("http://192.168.1.10:7001/api/v1/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))).status).toBe(401);
    // The rest of the sign-in is refused the same way.
    for (const response of [
      await authorizePage(new Request("https://home.example.com/api/v1/oauth/authorize", { headers: outside() })),
      await authorizeSubmit(new Request("https://home.example.com/api/v1/oauth/authorize", { method: "POST", headers: { ...outside(), "content-type": "application/x-www-form-urlencoded" }, body: "code=x" })),
      await oauthRegister(new Request("https://home.example.com/api/v1/oauth/register", { method: "POST", headers: { ...outside(), "content-type": "application/json" }, body: "{}" })),
    ]) {
      expect(response.status).toBe(403);
    }
    // An address of their own: there, and no longer on the devices' route.
    expect((await save(auth, { mode: "myDomain", url: "https://agents.example.com" })).status).toBe(200);
    expect(await call()).toEqual([true, true]);
    expect(await call("own")).toEqual([false, false]);
  });
});
