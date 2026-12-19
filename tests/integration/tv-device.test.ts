/**
 * FamilyFi Me on a TV (`me-tv`, `me:askOnly`): it pairs by the short code it shows, through the lookup
 * service's mailbox, over the route a phone pairs over (In-home access when the invite names none).
 * It signs in for one Things group, reads that group alone, asks for it under its own name, and
 * connects as a child's phone does: through remote access too, with the route's Cloudflare Access token.
 */
import { randomBytes } from "node:crypto";
import { ConnectionTrustMode, ConnectionTransport, GroupKind } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as createEndpoint } from "@/app/api/v1/connection/endpoints/route";
import { GET as connection } from "@/app/api/v1/connection/route";
import { PUT as assignDevice } from "@/app/api/v1/devices/[mac]/assignment/route";
import { GET as listDevices } from "@/app/api/v1/devices/route";
import { GET as groups } from "@/app/api/v1/groups/route";
import { GET as oneGroup } from "@/app/api/v1/groups/[id]/route";
import { POST as fileAsk } from "@/app/api/v1/groups/[id]/asks/route";
import { POST as declineAsk } from "@/app/api/v1/groups/[id]/asks/[askId]/decline/route";
import { POST as pauseGroup } from "@/app/api/v1/groups/[id]/rules/[ruleId]/pause/route";
import { POST as refresh } from "@/app/api/v1/auth/refresh/route";
import { POST as invite } from "@/app/api/v1/paired/invites/route";
import { GET as inviteStatus } from "@/app/api/v1/paired/invites/[id]/route";
import { DELETE as cancelTvCode, GET as tvCodeCheck } from "@/app/api/v1/paired/tv-codes/[code]/route";
import { GET as listRules } from "@/app/api/v1/rules/route";
import { verifyManifest } from "@/lib/companion-trust";
import { openOnTv, tvCheckNumber, tvKeyPair } from "@/lib/tv-pairing";
import type { Device, Group } from "@/lib/types";
import { registerPush } from "@/server/alerts/registrations";
import { ensureConnectionIdentity } from "@/server/connection";
import { prisma } from "@/server/db";
import { ensureDemoRoute } from "@/server/demo";
import { deleteGroup } from "@/server/groups";
import { currentHouseholdId } from "@/server/household-context";
import { setTvMailboxFetchForTests } from "@/server/tv-pairing";
import { resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, claimInvite, type Claim, decodePairingCode, pairChildPhone, pairingAdminAuth, pairPhone } from "../helpers/pairing";

const json = { "content-type": "application/json" };
const ACCESS_TOKEN = { clientId: "0123456789abcdef0123456789abcdef.access", clientSecret: "s3cr3t-0123456789abcdef0123456789abcdef0123456789abcdef" };
const MINUTE = 60_000;
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** A stand-in for the lookup service's TV mailbox: TVs leave keys under codes, FamilyFi leaves boxes. */
function fakeMailbox() {
  const keys = new Map<string, string>();
  const boxes = new Map<string, string>();
  let down = false;
  let cancels = true;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    if (down) throw new TypeError("fetch failed");
    const code = new URL(String(input)).pathname.split("/").at(-1)!;
    const key = keys.get(code);
    if (!key) return new Response(null, { status: 404 });
    if (init?.method === "DELETE") {
      // A lookup service from before cancelling answers DELETE with 405.
      if (!cancels) return new Response(null, { status: 405 });
      if (boxes.has(code)) return new Response(null, { status: 409 });
      keys.delete(code);
      return new Response(null, { status: 204 });
    }
    if ((init?.method ?? "GET") === "GET") return Response.json({ publicKey: key, expiresAt: new Date(Date.now() + 10 * MINUTE).toISOString() });
    if (boxes.has(code)) return new Response(null, { status: 409 });
    const { sealed } = JSON.parse(String(init!.body)) as { sealed: string };
    // The lookup service's own limit (getfamilyfi.com lookup/src/tv.js): a real pairing code fits.
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(sealed)) return new Response(null, { status: 400 });
    boxes.set(code, sealed);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return {
    fetchImpl,
    boxes,
    keys,
    /** The check number the TV showing `code` shows, or a wrong one for a code no TV shows. */
    check(code: string) {
      const key = keys.get(code.toUpperCase().replace(/[^0-9A-Z]/g, ""));
      return key ? tvCheckNumber(key) : "0000";
    },
    /** A TV showing a code: its key pair is its own. */
    tv(code = "K7M2XP") {
      const pair = tvKeyPair();
      keys.set(code, pair.publicKey);
      return { code, ...pair };
    },
    goDown() {
      down = true;
    },
    /** The lookup service as it was before it could cancel a code. */
    cannotCancel() {
      cancels = false;
    },
  };
}

/** The household's In-home access route, which a TV pairs over. */
async function inHomeAccess() {
  const route = await prisma().connectionEndpoint.create({
    data: { url: "https://192.168.1.20:7003", transport: ConnectionTransport.lan, trustMode: ConnectionTrustMode.pinned, spkiSha256: "a".repeat(43), enabled: true },
  });
  await prisma().household.update({ where: { id: currentHouseholdId() }, data: { homeEndpointId: route.id } });
  return route;
}

/** The mailbox of the test running, so an invite says Yes to the number its TV shows unless it names one. */
let mailboxNow: ReturnType<typeof fakeMailbox> | null = null;

function inviteTv(auth: SessionAuth, body: Record<string, unknown>) {
  const check = mailboxNow && typeof body.tvCode === "string" ? mailboxNow.check(body.tvCode) : "0000";
  return invite(request("/api/v1/paired/invites", { method: "POST", auth, headers: json, body: JSON.stringify({ clientType: "me-tv", displayName: "Living room TV", check, ...body }) }));
}

const tvCodeParams = (code: string) => ({ params: Promise.resolve({ code }) });
const readCheck = (auth: SessionAuth, code: string) => tvCodeCheck(request(`/api/v1/paired/tv-codes/${code}`, { auth }), tvCodeParams(code));
const sayNo = (auth: SessionAuth, code: string) => cancelTvCode(request(`/api/v1/paired/tv-codes/${code}`, { method: "DELETE", auth }), tvCodeParams(code));

async function errorCode(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("FamilyFi Me on a TV", () => {
  let admin: SessionAuth;
  let mailbox: ReturnType<typeof fakeMailbox>;
  let denTv: { id: string };

  beforeEach(async () => {
    await resetDatabase();
    admin = await pairingAdminAuth();
    mailbox = fakeMailbox();
    mailboxNow = mailbox;
    setTvMailboxFetchForTests(mailbox.fetchImpl);
    denTv = await prisma().group.create({ data: { kind: GroupKind.things, name: "Den TV" } });
  });

  afterEach(() => {
    setTvMailboxFetchForTests(null);
    mailboxNow = null;
  });

  /** Pairs a TV the way it happens: the parent enters the TV's code, and the TV opens its box and claims it. */
  async function pairTv(groupId = denTv.id, headers: Record<string, string> = {}): Promise<Claim> {
    const tv = mailbox.tv();
    const created = await inviteTv(admin, { groupId, tvCode: "k7m-2xp" });
    expect(created.status).toBe(201);
    const { invite: made } = (await created.json()) as { invite: { id: string; code: string } };
    // Only the TV can read its pairing code: the answer carries the TV's own short code instead.
    expect(made.code).toBe("K7M2XP");
    const code = openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!);
    const decoded = decodePairingCode(code);
    expect(decoded.inviteId).toBe(made.id);
    const claimed = await claimInvite(decoded, "Apple TV", headers);
    expect(claimed.status).toBe(200);
    expect(((await (await inviteStatus(request(`/api/v1/paired/invites/${made.id}`, { auth: admin }), params(made.id))).json()) as { invite: { status: string } }).invite.status).toBe("claimed");
    return (await claimed.json()) as Claim;
  }

  it("pairs by the code the TV shows, over In-home access when the invite names no route, for a Things group", async () => {
    const home = await inHomeAccess();
    const tv = mailbox.tv();
    const created = await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code });
    const { invite: made } = (await created.json()) as { invite: { id: string } };
    const payload = decodePairingCode(openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!)).payload;
    // It names the TV as the parent did, for the TV's "Join this home?".
    expect(payload).toMatchObject({ clientType: "me-tv", url: home.url, pin: "a".repeat(43), name: "Living room TV" });
    expect(payload.access).toBeUndefined();

    const claimed = (await (await claimInvite(decodePairingCode(openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!)), "Apple TV")).json()) as Claim & { session: { displayName: string } };
    // It is called what the parent named it, and signs in for the Things group, as no account.
    expect(claimed.device).toMatchObject({ displayName: "Living room TV", clientType: "me-tv", scope: "me:askOnly" });
    expect(claimed.session.displayName).toBe("Den TV");
    const device = await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claimed.device.id } });
    expect(device).toMatchObject({ groupId: denTv.id, accountId: null, parentDeviceId: null });
    expect(made.id).toBeTruthy();
  });

  it("pairs over the route it is given, behind Cloudflare Access too, and is handed every route and its token", async () => {
    const home = await inHomeAccess();
    const created = await createEndpoint(
      request("/api/v1/connection/endpoints", { method: "POST", auth: admin, headers: json, body: JSON.stringify({ url: "https://familyfi.example.com", transport: "cloudflare", trustMode: "system", serviceToken: ACCESS_TOKEN }) }),
    );
    expect(created.status).toBe(201);
    const remote = ((await created.json()) as { endpoint: { id: string; url: string } }).endpoint;
    const tv = mailbox.tv();
    expect((await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code, endpointId: remote.id })).status).toBe(201);
    const decoded = decodePairingCode(openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!));
    // As a child's phone's code: the remote route, with its Access token.
    expect(decoded.payload).toMatchObject({ clientType: "me-tv", url: remote.url, access: ACCESS_TOKEN });
    const claim = (await (await claimInvite(decoded, "Apple TV", { "x-familyfi-via": "tunnel" })).json()) as Claim;
    const household = await ensureConnectionIdentity();
    const manifest = verifyManifest(claim.connection!.manifest, JSON.parse(household.instancePublicKey!).x, household.instanceId!);
    expect(manifest.endpoints.map((route) => route.url)).toEqual(expect.arrayContaining([home.url, remote.url]));
    expect(manifest.edgeCredentials).toHaveLength(1);
    const read = await connection(request("/api/v1/connection", { auth: bearer(claim.token) }));
    expect(read.status).toBe(200);
    const again = (await read.json()) as { endpointManifest: { signedPayload: string } };
    expect(JSON.parse(Buffer.from(again.endpointManifest.signedPayload, "base64url").toString("utf8")).edgeCredentials).toHaveLength(1);
  });

  it("pairs in the demo, through the demo's own address", async () => {
    const saved = { mode: process.env.FAMILYFI_MODE, url: process.env.FAMILYFI_DEMO_URL };
    process.env.FAMILYFI_MODE = "demo";
    process.env.FAMILYFI_DEMO_URL = "https://demo.familyfi.test";
    try {
      await ensureDemoRoute();
      const route = await prisma().connectionEndpoint.findUniqueOrThrow({ where: { url: "https://demo.familyfi.test" } });
      const tv = mailbox.tv();
      expect((await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code, endpointId: route.id })).status).toBe(201);
      const decoded = decodePairingCode(openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!));
      expect(decoded.payload.url).toBe(route.url);
      expect((await claimInvite(decoded, "Fire TV", { "x-familyfi-via": "tunnel" })).status).toBe(200);
    } finally {
      for (const [key, value] of [["FAMILYFI_MODE", saved.mode], ["FAMILYFI_DEMO_URL", saved.url]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("refuses a person's group, a code no TV shows, no route, and a lookup service it can't reach", async () => {
    const emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
    mailbox.tv();
    expect(await errorCode(await inviteTv(admin, { groupId: denTv.id, tvCode: "K7M2XP" }))).toBe("home_route_required");
    expect(await errorCode(await inviteTv(admin, { groupId: denTv.id, tvCode: "K7M2XP", endpointId: "missing" }))).toBe("not_found");
    await inHomeAccess();
    expect(await errorCode(await inviteTv(admin, { groupId: emma.id, tvCode: "K7M2XP" }))).toBe("things_group_required");
    expect(await errorCode(await inviteTv(admin, { groupId: denTv.id, tvCode: "K0M2XP" }))).toBe("invalid_tv_code");
    expect(await errorCode(await inviteTv(admin, { groupId: denTv.id, tvCode: "ZZZ999" }))).toBe("tv_code_not_found");
    mailbox.goDown();
    const unreachable = await inviteTv(admin, { groupId: denTv.id, tvCode: "K7M2XP" });
    expect(unreachable.status).toBe(502);
    expect(await errorCode(unreachable)).toBe("tv_unreachable");
    // Nothing anyone could claim was left behind.
    expect(await prisma().pairing.count({ where: { clientType: "me-tv", expiresAt: { gt: new Date() } } })).toBe(0);
  });

  it("shows the parent the TV's check number first, and seals nothing until Yes names the same number", async () => {
    await inHomeAccess();
    const tv = mailbox.tv();
    const read = await readCheck(admin, "k7m-2xp");
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("no-store");
    const { check } = (await read.json()) as { check: string };
    expect(check).toBe(tvCheckNumber(tv.publicKey));
    expect(mailbox.boxes.size).toBe(0);

    // An invite with no number, or another TV's, is refused, and nothing is left for the TV.
    expect(await errorCode(await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code, check: undefined }))).toBe("invalid_request");
    const other = String((Number(check) + 1) % 10_000).padStart(4, "0");
    const changed = await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code, check: other });
    expect(changed.status).toBe(409);
    expect(await errorCode(changed)).toBe("tv_check_changed");
    expect(mailbox.boxes.size).toBe(0);
    expect(await prisma().pairing.count({ where: { clientType: "me-tv" } })).toBe(0);

    expect((await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code, check })).status).toBe(201);
    expect(mailbox.boxes.has(tv.code)).toBe(true);
  });

  it("cancels the code after a parent's No, so the TV shows a new one, and never once Yes sent it", async () => {
    await inHomeAccess();
    const tv = mailbox.tv();
    const no = await sayNo(admin, tv.code);
    expect(no.status).toBe(204);
    expect(mailbox.keys.has(tv.code)).toBe(false);
    expect(await errorCode(await readCheck(admin, tv.code))).toBe("tv_code_not_found");
    // A code already gone is cancelled too.
    expect((await sayNo(admin, tv.code)).status).toBe(204);
    expect(await errorCode(await sayNo(admin, "K0M2XP"))).toBe("invalid_tv_code");

    const sent = mailbox.tv("R4T9WN");
    expect((await inviteTv(admin, { groupId: denTv.id, tvCode: sent.code })).status).toBe(201);
    expect(await errorCode(await sayNo(admin, sent.code))).toBe("tv_code_used");
    // Before the lookup service could cancel, a No still answers: the code runs out on its own.
    mailbox.cannotCancel();
    const older = mailbox.tv("H3N8QE");
    expect((await sayNo(admin, older.code)).status).toBe(204);
    expect(mailbox.keys.has(older.code)).toBe(true);
    mailbox.goDown();
    expect(await errorCode(await sayNo(admin, "K7M2XP"))).toBe("tv_unreachable");
    expect(await errorCode(await readCheck(admin, "K7M2XP"))).toBe("tv_unreachable");
  });

  it("refuses a second parent pairing the same TV code, and cancels the second invite", async () => {
    await inHomeAccess();
    mailbox.tv();
    expect((await inviteTv(admin, { groupId: denTv.id, tvCode: "K7M2XP" })).status).toBe(201);
    expect(await errorCode(await inviteTv(admin, { groupId: denTv.id, tvCode: "K7M2XP" }))).toBe("tv_code_used");
    expect(await prisma().pairing.count({ where: { clientType: "me-tv", expiresAt: { gt: new Date() } } })).toBe(1);
  });

  it("reads its own group alone, never a shared Thing or a child's", async () => {
    await inHomeAccess();
    const emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
    const xbox = await prisma().group.create({ data: { kind: GroupKind.things, name: "Xbox", kidsCanAsk: true } });
    const claim = await pairTv();
    const auth = bearer(claim.token);
    const listed = ((await (await groups(request("/api/v1/groups", { auth }))).json()) as { groups: Group[] }).groups;
    expect(listed.map((group) => group.name)).toEqual(["Den TV"]);
    expect((await oneGroup(request(`/api/v1/groups/${xbox.id}`, { auth }), params(xbox.id))).status).toBe(404);
    expect((await oneGroup(request(`/api/v1/groups/${emma.id}`, { auth }), params(emma.id))).status).toBe(404);
    expect((await listRules(request(`/api/v1/rules?groupId=${xbox.id}`, { auth }))).status).toBe(404);
    // A child's phone does not see the TV's group unless a parent shares it.
    const child = await pairChildPhone(admin, emma.id);
    const childReads = ((await (await groups(request("/api/v1/groups", { auth: bearer(child.token) }))).json()) as { groups: Group[] }).groups;
    expect(childReads.map((group) => group.name)).toEqual(["Emma", "Xbox"]);
  });

  it("asks to unblock its group under its own name, and parents' phones hear which TV asked", async () => {
    await inHomeAccess();
    await prisma().household.update({ where: { id: currentHouseholdId() }, data: { alertsRelayEnabled: true } });
    const phone = (await pairPhone(admin)).device.id;
    await registerPush({ deviceId: phone }, phone, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["ask.new"] });
    const xbox = await prisma().group.create({ data: { kind: GroupKind.things, name: "Xbox", kidsCanAsk: true } });
    const claim = await pairTv();
    const until = new Date(Date.now() + 3 * 60 * MINUTE).toISOString();
    for (const group of [denTv.id, xbox.id]) {
      const paused = await pauseGroup(request(`/api/v1/groups/${group}/rules/internet/pause`, { method: "POST", auth: admin, headers: json, body: JSON.stringify({ until }) }), { params: Promise.resolve({ id: group, ruleId: "internet" }) });
      expect(paused.status).toBe(200);
    }

    const asked = await fileAsk(request(`/api/v1/groups/${denTv.id}/asks`, { method: "POST", auth: bearer(claim.token), headers: json, body: JSON.stringify({ about: "pause", minutes: 60 }) }), params(denTv.id));
    expect(asked.status).toBe(200);
    const ask = ((await asked.json()) as { group: Group }).group.ask!;
    expect(ask).toMatchObject({ about: "pause", minutes: 60, state: "waiting" });

    // The parent's card names the TV that asked, as it names a child on a shared Thing.
    const card = ((await (await oneGroup(request(`/api/v1/groups/${denTv.id}`, { auth: admin }), params(denTv.id))).json()) as { group: Group }).group;
    expect(card.ask?.from).toEqual({ groupId: denTv.id, name: "Living room TV" });
    const alerts = await prisma().alertEvent.findMany({ where: { kind: "ask.new" } });
    expect(alerts.map((alert) => alert.detail)).toEqual([{ g: denTv.id, n: "Living room TV", t: "Den TV", a: "pause", m: 60, e: expect.any(Number), i: ask.id }]);

    // It asks for its own group alone.
    const elsewhere = await fileAsk(request(`/api/v1/groups/${xbox.id}/asks`, { method: "POST", auth: bearer(claim.token), headers: json, body: JSON.stringify({ about: "pause" }) }), params(xbox.id));
    expect(elsewhere.status).toBe(404);
  });

  it("keeps its own ask on a group a parent also shares with children, never a child's", async () => {
    await inHomeAccess();
    await prisma().group.update({ where: { id: denTv.id }, data: { kidsCanAsk: true } });
    const emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
    const claim = await pairTv();
    const child = await pairChildPhone(admin, emma.id);
    const until = new Date(Date.now() + 3 * 60 * MINUTE).toISOString();
    expect((await pauseGroup(request(`/api/v1/groups/${denTv.id}/rules/internet/pause`, { method: "POST", auth: admin, headers: json, body: JSON.stringify({ until }) }), { params: Promise.resolve({ id: denTv.id, ruleId: "internet" }) })).status).toBe(200);

    // Emma asks about the TV from her phone, and a parent says Not now.
    const asked = await fileAsk(request(`/api/v1/groups/${denTv.id}/asks`, { method: "POST", auth: bearer(child.token), headers: json, body: JSON.stringify({ about: "pause" }) }), params(denTv.id));
    expect(asked.status).toBe(200);
    const emmasAsk = ((await asked.json()) as { group: Group }).group.ask!;
    const declined = await declineAsk(request(`/api/v1/groups/${denTv.id}/asks/${emmasAsk.id}/decline`, { method: "POST", auth: admin }), { params: Promise.resolve({ id: denTv.id, askId: emmasAsk.id }) });
    expect(declined.status).toBe(200);

    // The TV never reads Emma's Not now as its own, so it can still ask.
    const auth = bearer(claim.token);
    const listed = ((await (await groups(request("/api/v1/groups", { auth }))).json()) as { groups: Group[] }).groups;
    expect(listed[0]?.ask).toBeUndefined();
    const one = ((await (await oneGroup(request(`/api/v1/groups/${denTv.id}`, { auth }), params(denTv.id))).json()) as { group: Group }).group;
    expect(one.ask).toBeUndefined();

    // Its own ask is the one it reads, even after Emma asks again.
    const mine = await fileAsk(request(`/api/v1/groups/${denTv.id}/asks`, { method: "POST", auth, headers: json, body: JSON.stringify({ about: "pause", minutes: 60 }) }), params(denTv.id));
    expect(mine.status).toBe(200);
    const tvAsk = ((await mine.json()) as { group: Group }).group.ask!;
    expect(tvAsk).toMatchObject({ minutes: 60, state: "waiting" });
    const reread = ((await (await groups(request("/api/v1/groups", { auth }))).json()) as { groups: Group[] }).groups;
    expect(reread[0]?.ask?.id).toBe(tvAsk.id);
  });

  it("claims, reads and renews through remote access, as a child's phone does, and is never tied to a device from there", async () => {
    await inHomeAccess();
    const mac = "02:00:00:00:03:0d";
    await seedDevice({ mac });
    await prisma().device.update({ where: { mac }, data: { ip: "192.0.2.61" } });
    const tv = mailbox.tv();
    await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code });
    const decoded = decodePairingCode(openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!));
    const tunnelled = await claimInvite(decoded, "Apple TV", { "x-familyfi-via": "tunnel", "x-forwarded-for": "192.0.2.61" });
    expect(tunnelled.status).toBe(200);
    const claim = (await tunnelled.json()) as Claim;
    // Through a tunnel FamilyFi never sees which device on the network this is.
    expect(await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).toMatchObject({ networkMac: null });
    const read = await groups(new Request("http://localhost/api/v1/groups", { headers: { authorization: `Bearer ${claim.token}`, "x-familyfi-via": "tunnel" } }));
    expect(read.status).toBe(200);
    const renewed = await refresh(
      new Request("http://localhost/api/v1/auth/refresh", { method: "POST", headers: { ...json, "x-familyfi-via": "tunnel" }, body: JSON.stringify({ refreshToken: claim.refreshToken }) }),
    );
    expect(renewed.status).toBe(200);
  });

  it("pairs, reads and renews through the home port, which the gateway marks as a tunnel too", async () => {
    await inHomeAccess();
    const tv = mailbox.tv();
    await inviteTv(admin, { groupId: denTv.id, tvCode: tv.code });
    const decoded = decodePairingCode(openOnTv(tv.secretKey, mailbox.boxes.get(tv.code)!));
    // What the phone gateway's home port hands the app (`homeHeaders`).
    const homePort = { "x-familyfi-via": "tunnel", "x-familyfi-home": "1" };
    const claimed = await claimInvite(decoded, "Apple TV", homePort);
    expect(claimed.status).toBe(200);
    const claim = (await claimed.json()) as Claim;
    const read = await groups(new Request("http://localhost/api/v1/groups", { headers: { authorization: `Bearer ${claim.token}`, ...homePort } }));
    expect(read.status).toBe(200);
    const renewed = await refresh(
      new Request("http://localhost/api/v1/auth/refresh", { method: "POST", headers: { ...json, ...homePort }, body: JSON.stringify({ refreshToken: claim.refreshToken, appVersion: "1.3.0" }) }),
    );
    expect(renewed.status).toBe(200);
  });

  it("is tied to the TV it pairs from, which goes into its Things group and stays there", async () => {
    await inHomeAccess();
    const mac = "02:00:00:00:03:0c";
    await seedDevice({ mac });
    await prisma().device.update({ where: { mac }, data: { ip: "192.0.2.60" } });
    const claim = await pairTv(denTv.id, { "x-forwarded-for": "192.0.2.60" });
    expect(await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).toMatchObject({ networkMac: mac, networkMacSource: "seen" });
    const tv = ((await (await listDevices(request("/api/v1/devices", { auth: admin }))).json()) as { devices: Device[] }).devices.find((device) => device.mac === mac)!;
    expect(tv.groupId).toBe(denTv.id);
    expect(tv.pairedApp).toMatchObject({ clientType: "me-tv", groupId: denTv.id, person: "Den TV" });
    const move = (body: Record<string, unknown>) =>
      assignDevice(request(`/api/v1/devices/${mac}/assignment`, { method: "PUT", auth: admin, headers: json, body: JSON.stringify(body) }), { params: Promise.resolve({ mac }) });
    expect(await errorCode(await move({ groupId: null }))).toBe("paired_device_locked");
    expect((await move({ groupId: null, override: true })).status).toBe(200);
  });

  it("is signed out when its group is deleted", async () => {
    await inHomeAccess();
    const claim = await pairTv();
    await deleteGroup(denTv.id);
    expect((await groups(request("/api/v1/groups", { auth: bearer(claim.token) }))).status).toBe(401);
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).revokedAt).not.toBeNull();
  });
});
