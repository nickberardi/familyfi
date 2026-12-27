import { createHash, createPrivateKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { say } from "@/i18n/message";
import { isPrivateOrigin } from "@/lib/connection-routes";
import { isServerOrigin } from "@/lib/pairing-code";
import { AccountKind, AssistantMode, ConnectionTransport, ConnectionTrustMode, EdgeAuth, RouteKind, type Household, type Session } from "@prisma/client";
import { decryptSecret, encryptSecret, randomToken } from "./crypto";
import { prisma } from "./db";
import { isFullApp } from "./device-scope";
import { edgeCredentials, recordDelivered } from "./edge-auth";
import { demoModeEnabled } from "./env";
import { lookupAddress } from "./lookup-address";
import { currentHouseholdId } from "./household-context";
import { MessageError } from "./message-error";

const SPKI_SHA256 = /^[A-Za-z0-9_-]{43}$/;

type ConnectionSession = Session & { account: { kind: AccountKind; isAdmin: boolean } | null; device?: { clientType: string; scope: string } | null };

/**
 * Only a person in a browser, or their app (`app:full`), may administer. A Watch, an agent or the
 * app's `rulesOnly` sign-in is never an administrator, whoever it acts as: its scope bounds it.
 */
export function isAdministrator(session: ConnectionSession): boolean {
  if (session.device && !isFullApp(session.device)) return false;
  return session.account?.kind === AccountKind.recovery || session.account?.isAdmin === true;
}

export async function ensureConnectionIdentity() {
  await prisma().household.upsert({ where: { id: currentHouseholdId() }, update: {}, create: { id: currentHouseholdId() } });
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  if (household.instanceId && household.instancePublicKey && household.instancePrivateKeyCiphertext && household.instancePrivateKeyIv && household.instancePrivateKeyAuthTag) {
    return household.routeLookupEnabled && !household.lookupId ? ensureLookupId() : household;
  }
  const keys = generateKeyPairSync("ed25519");
  const publicKey = JSON.stringify(keys.publicKey.export({ format: "jwk" }));
  const privateKey = JSON.stringify(keys.privateKey.export({ format: "jwk" }));
  const secret = encryptSecret(privateKey);
  // Only while it still has none: two first requests each make a key, and a phone paired with the one
  // the other replaced could never trust this household again.
  await prisma().household.updateMany({
    where: {
      id: currentHouseholdId(),
      OR: [{ instanceId: null }, { instancePublicKey: null }, { instancePrivateKeyCiphertext: null }, { instancePrivateKeyIv: null }, { instancePrivateKeyAuthTag: null }],
    },
    data: {
      instanceId: `ff_${randomToken(12)}`,
      instancePublicKey: publicKey,
      instancePrivateKeyCiphertext: new Uint8Array(secret.ciphertext),
      instancePrivateKeyIv: new Uint8Array(secret.iv),
      instancePrivateKeyAuthTag: new Uint8Array(secret.authTag),
      ...(household.routeLookupEnabled && !household.lookupId ? { lookupId: newLookupId() } : {}),
    },
  });
  return prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
}

/** 128 random bits: only the household and its paired phones know it, so nobody can claim it first. */
function newLookupId(): string {
  return randomToken(16);
}

/** Gives the household a lookup id, once, whichever process gets there first. */
async function ensureLookupId() {
  await prisma().household.updateMany({ where: { id: currentHouseholdId(), lookupId: null, routeLookupEnabled: true }, data: { lookupId: newLookupId() } });
  return prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
}

/** The household's signing key: what makes a manifest, or a request to the lookup service, its own. */
export function householdSigningKey(household: Pick<Household, "instancePrivateKeyCiphertext" | "instancePrivateKeyIv" | "instancePrivateKeyAuthTag">): KeyObject {
  const privateJwk = JSON.parse(decryptSecret({
    ciphertext: Buffer.from(household.instancePrivateKeyCiphertext!), iv: Buffer.from(household.instancePrivateKeyIv!), authTag: Buffer.from(household.instancePrivateKeyAuthTag!),
  }));
  return createPrivateKey({ key: privateJwk, format: "jwk" });
}

/** Where paired phones look this household up, or null while it is not published there. */
export function householdLookup(household: Pick<Household, "lookupId" | "routeLookupEnabled">): string | null {
  return household.routeLookupEnabled && household.lookupId && !demoModeEnabled() ? lookupAddress(household.lookupId) : null;
}

export function instanceFingerprint(publicKey: string): string {
  const jwk = JSON.parse(publicKey) as { x: string };
  return createHash("sha256").update(Buffer.from(jwk.x, "base64url")).digest("base64url");
}

/**
 * The fields a route is served with, to administrators and phones alike. A `domain` route's tunnel
 * credential never is, and neither is an Access token: only whether one guards the route, and its version.
 */
export function publicEndpoint(endpoint: {
  id: string; url: string; kind: RouteKind; transport: ConnectionTransport; trustMode: ConnectionTrustMode; spkiSha256: string | null; priority: number; enabled: boolean;
  edgeAuth: EdgeAuth; edgeTokenVersion: number;
}) {
  return {
    id: endpoint.id, url: endpoint.url, kind: endpoint.kind, transport: endpoint.transport, trustMode: endpoint.trustMode, spkiSha256: endpoint.spkiSha256, priority: endpoint.priority, enabled: endpoint.enabled,
    edgeAuth: endpoint.edgeAuth, edgeTokenVersion: endpoint.edgeAuth === EdgeAuth.serviceToken ? endpoint.edgeTokenVersion : null,
  };
}

/** Quick and domain routes follow FamilyFi's own tunnel; only Remote access may change them. */
export function isManagedRoute(endpoint: { kind: RouteKind }): boolean {
  return endpoint.kind !== RouteKind.own;
}

/**
 * The routes phones may use, signed with the household key. A paired device (`deviceId`) also gets
 * the service tokens of the routes behind Cloudflare Access — never a browser session. The copy for
 * the lookup service (`published`) carries the route Remote access publishes, whatever its transport
 * (My domain's is `lan`) unless its address is private, and leaves out the home route and every other
 * home-network route, so the household's own addresses never leave home. Every copy carries `sequence`, the time it was signed in milliseconds, so a phone
 * never trades the routes it holds for an older list, and `lookup`, where phones find newer ones.
 */
export async function signedEndpointManifest(options: { deviceId?: string | null; published?: boolean } = {}) {
  const household = await ensureConnectionIdentity();
  const rows = await prisma().connectionEndpoint.findMany({ where: { householdId: household.id, enabled: true }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }] });
  const endpoints = options.published
    ? rows.filter(
        (row) =>
          row.id !== household.homeEndpointId &&
          (row.transport !== ConnectionTransport.lan || (row.id === household.remoteEndpointId && !isPrivateOrigin(row.url))),
      )
    : rows;
  const credentials = options.deviceId ? edgeCredentials(endpoints) : [];
  const issued = new Date();
  const lookup = householdLookup(household);
  const payload = JSON.stringify({
    instanceId: household.instanceId,
    endpoints: endpoints.map(publicEndpoint),
    ...(options.deviceId ? { edgeCredentials: credentials } : {}),
    sequence: issued.getTime(),
    issuedAt: issued.toISOString(),
    ...(lookup ? { lookup } : {}),
  });
  if (options.deviceId) await recordDelivered(options.deviceId, credentials);
  return {
    instanceId: household.instanceId!,
    endpoints: endpoints.map(publicEndpoint),
    signedPayload: Buffer.from(payload).toString("base64url"),
    signature: sign(null, Buffer.from(payload), householdSigningKey(household)).toString("base64url"),
  };
}

/** A route is a bare HTTPS origin: no credentials, path, query or fragment. */
export function httpsOrigin(value: string): URL {
  const refused = () => Object.assign(new MessageError(say("errors.routeNotHttps")), { code: "not_https_origin" });
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw refused();
  }
  if (!isServerOrigin(value)) throw refused();
  return url;
}

export function assertEndpoint(input: { url: string; transport: ConnectionTransport; trustMode: ConnectionTrustMode; spkiSha256?: string | null }) {
  const url = httpsOrigin(input.url);
  if (input.trustMode === ConnectionTrustMode.pinned && input.transport !== ConnectionTransport.lan) throw new MessageError(say("errors.routePinnedLanOnly"));
  if (input.trustMode === ConnectionTrustMode.pinned && !input.spkiSha256) throw new MessageError(say("errors.routePinMissing"));
  if (input.trustMode === ConnectionTrustMode.system && input.spkiSha256) throw new MessageError(say("errors.routePinUnexpected"));
  if (input.spkiSha256 && !SPKI_SHA256.test(input.spkiSha256)) throw new MessageError(say("errors.routePinFormat"));
  return url.origin;
}

export async function hasPendingPairing(endpointId: string): Promise<boolean> {
  return (await prisma().pairing.count({ where: { endpointId, claimedAt: null, expiresAt: { gt: new Date() } } })) > 0;
}

export function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002"); // not shown: a code or name to match
}

type Db = Parameters<Parameters<ReturnType<typeof prisma>["$transaction"]>[0]>[0];

/**
 * Revokes everything paired from a device, and everything paired from those in turn: a phone's
 * Watches, and the phones and agents its invites paired. Their sessions end, and invites they made
 * that are still waiting are cancelled, so nothing paired from a revoked device outlives it.
 */
async function revokeCompanions(id: string, db: Db, now: Date) {
  let parents = [id];
  const seen = new Set(parents);
  while (parents.length) {
    // A child's phone's invite has no parent, but the phone that made it still cancels it.
    await db.pairing.updateMany({
      where: { OR: [{ parentDeviceId: { in: parents } }, { madeByDeviceId: { in: parents } }], claimedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
    // Revoked records are walked too: a phone re-paired under one still descends from its ancestors.
    const companions = await db.pairedDevice.findMany({ where: { parentDeviceId: { in: parents } }, select: { id: true } });
    const ids = companions.map((companion) => companion.id).filter((companion) => !seen.has(companion));
    for (const companion of ids) seen.add(companion);
    await db.session.updateMany({ where: { deviceId: { in: ids }, revokedAt: null }, data: { revokedAt: now } });
    await db.pairedDevice.updateMany({ where: { id: { in: ids }, revokedAt: null }, data: { revokedAt: now } });
    await forgetRevoked(ids, db);
    parents = ids;
  }
}

/**
 * A revoked device gets no more alerts, and an agent no Cloudflare identity: revoking keeps its record,
 * so its push registration, waiting alerts and Cloudflare Access link are deleted here rather than by the
 * record's cascade.
 */
async function forgetRevoked(ids: string[], db: Db) {
  await db.alertEvent.deleteMany({ where: { deviceId: { in: ids } } });
  await db.pushRegistration.deleteMany({ where: { deviceId: { in: ids } } });
  await db.cloudflareAccessIdentity.deleteMany({ where: { deviceId: { in: ids } } });
}

/**
 * Once Remote access for AI assistants no longer signs them in through a Cloudflare team, the agents its
 * sign-ins linked (src/server/mcp-cloudflare-access.ts) can never be reached again: they are revoked,
 * which deletes the links and their refresh tokens.
 */
export async function endAssistantLinks(teamDomain: string | null, db: Db) {
  if (!teamDomain) return;
  if (await db.household.count({ where: { assistantMode: AssistantMode.cloudflare, assistantTeamDomain: teamDomain } })) return;
  const links = await db.cloudflareAccessIdentity.findMany({ where: { teamDomain }, select: { deviceId: true } });
  for (const link of links) await revokeDevice(link.deviceId, db);
}

/** Hands what a device paired to the device that paired it, so deleting its record keeps them under their ancestors. */
async function detachDevice(id: string, db: Db) {
  const device = await db.pairedDevice.findUnique({ where: { id }, select: { parentDeviceId: true } });
  if (device) await db.pairedDevice.updateMany({ where: { parentDeviceId: id }, data: { parentDeviceId: device.parentDeviceId } });
}

/**
 * Revokes a paired device and ends its sessions; everything paired from it goes with it. Resolves false when
 * there is no such device still active.
 */
export async function revokeDevice(id: string, db: Db = prisma() as unknown as Db, now = new Date()): Promise<boolean> {
  const updated = await db.pairedDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  if (!updated.count) return false;
  await db.session.updateMany({ where: { deviceId: id, revokedAt: null }, data: { revokedAt: now } });
  await forgetRevoked([id], db);
  await revokeCompanions(id, db, now);
  return true;
}

/**
 * Deletes a paired device's record for good, signing out anything it still had; everything paired
 * from it is revoked with it. Sessions, pairings and change history keep their rows with the device
 * reference cleared, so the Sync log still shows what changed, just not from which device.
 */
export async function removeDevice(id: string, db: Db = prisma() as unknown as Db, now = new Date()): Promise<boolean> {
  // Revoked first: an invite or a companion being made from it waits for this and is refused, rather than
  // slipping in after its companions were revoked and outliving the record.
  await db.pairedDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  await db.session.updateMany({ where: { deviceId: id, revokedAt: null }, data: { revokedAt: now } });
  await revokeCompanions(id, db, now);
  await detachDevice(id, db);
  const removed = await db.pairedDevice.deleteMany({ where: { id } });
  return removed.count === 1;
}

/**
 * An adult who is no longer an administrator keeps no paired devices: every phone, Watch and agent
 * acting as them is signed out and its record deleted, and any invite still pending for them is
 * cancelled, so a code made before the change cannot be claimed after it.
 */
export async function removeAccountDevices(accountId: string, db: Db = prisma() as unknown as Db, now = new Date()): Promise<number> {
  const devices = await db.pairedDevice.findMany({ where: { accountId }, select: { id: true } });
  for (const device of devices) await removeDevice(device.id, db, now);
  // Invites for them, and invites they made (a child's phone's names no account).
  await db.pairing.updateMany({ where: { OR: [{ accountId }, { createdByAccountId: accountId }], claimedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
  return devices.length;
}

/**
 * Signs out every child's phone (FamilyFi Me) that signs in for this group: each is revoked, its
 * record kept, and invites still waiting for the group are cancelled.
 */
export async function revokeGroupDevices(groupId: string, db: Db = prisma() as unknown as Db, now = new Date()): Promise<number> {
  const devices = await db.pairedDevice.findMany({ where: { groupId, revokedAt: null }, select: { id: true } });
  for (const device of devices) await revokeDevice(device.id, db, now);
  await db.pairing.updateMany({ where: { groupId, claimedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
  return devices.length;
}

/** Deletes every revoked phone's record; the live-test harness alone can leave hundreds. */
export async function removeRevokedDevices(): Promise<number> {
  return prisma().$transaction(async (db) => {
    const revoked = await db.pairedDevice.findMany({ where: { revokedAt: { not: null } }, select: { id: true } });
    // One at a time, so a chain of revoked records hands its devices up to the nearest one that stays.
    for (const device of revoked) await detachDevice(device.id, db);
    const removed = await db.pairedDevice.deleteMany({ where: { id: { in: revoked.map((device) => device.id) } } });
    return removed.count;
  });
}

/** What anyone may read to recognise this household's server: its name, instance id and public key. */
export async function publicIdentity() {
  const household = await ensureConnectionIdentity();
  return {
    protocolVersion: 1,
    householdName: household.displayName,
    instanceId: household.instanceId,
    publicKey: JSON.parse(household.instancePublicKey!),
    keyFingerprint: instanceFingerprint(household.instancePublicKey!),
  };
}
