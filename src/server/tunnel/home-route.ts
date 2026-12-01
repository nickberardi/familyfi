import { X509Certificate } from "node:crypto";
import { ConnectionTransport, ConnectionTrustMode, RouteKind, type ConnectionEndpoint, type Household } from "@prisma/client";
import { isUniqueViolation } from "../connection";
import { decryptSecret, encryptSecret } from "../crypto";
import { prisma } from "../db";
import { demoModeEnabled } from "../env";
import { type HomeCertificate, isHomeCertificate, makeHomeCertificate } from "../home-certificate";
import { currentHouseholdId } from "../household-context";
import { spkiSha256 } from "../spki";
import { startPhoneGateway } from "./phone-gateway";

/**
 * FamilyFi's own route on the home network. The home port (FAMILYFI_HOME_PORT, 7003 by default, published
 * by the Compose file) serves the phone-only gateway over HTTPS with a self-signed certificate, and the
 * home route points phones at it, at the host of the household's home network address. Phones trust it by
 * the certificate's pin, which they get from the pairing code a parent scans in person, so it needs no
 * domain or certificate authority.
 *
 * It is a `lan` route the household does not run: Remote access leaves it on whatever it publishes, so a
 * phone can pair with Remote access Off, and a phone at home learns the routes in use now (a quick
 * tunnel's new address) over it. Phones try it last on cellular. Its id, `Household.homeEndpointId`,
 * tells it apart from a My domain route, whose shape it shares so every phone already reads it.
 */

/** Its priority: after every route a household saves, so it is the last a phone tries. */
export const HOME_ROUTE_PRIORITY = 1000;

/** The home port, or null when FAMILYFI_HOME_PORT is not a port number (the home route is then off). */
export function homePort(env: Partial<NodeJS.ProcessEnv> = process.env): number | null {
  const port = Number(env.FAMILYFI_HOME_PORT?.trim() || "7003");
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

/** The home route's address for a home network address: its host, on the home port, over HTTPS. */
export function homeRouteUrl(homeUrl: string | null, port: number | null): string | null {
  if (!homeUrl || !port) return null;
  try {
    const url = new URL(homeUrl);
    return `https://${url.hostname}:${port}`;
  } catch {
    return null;
  }
}

type Stored = Pick<Household, "homeCertificate" | "homeKeyCiphertext" | "homeKeyIv" | "homeKeyAuthTag">;

function storedCertificate(household: Stored): HomeCertificate | null {
  if (!household.homeCertificate || !household.homeKeyCiphertext || !household.homeKeyIv || !household.homeKeyAuthTag) return null;
  const pair = {
    certificate: household.homeCertificate,
    privateKey: decryptSecret({ ciphertext: Buffer.from(household.homeKeyCiphertext), iv: Buffer.from(household.homeKeyIv), authTag: Buffer.from(household.homeKeyAuthTag) }),
  };
  return isHomeCertificate(pair) ? pair : null;
}

/** The home port's certificate and its pin, made once and kept, so paired phones keep trusting it. */
export async function homeCertificate(): Promise<HomeCertificate & { pin: string }> {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  let pair = storedCertificate(household);
  if (!pair) {
    pair = makeHomeCertificate();
    const key = encryptSecret(pair.privateKey);
    await prisma().household.update({
      where: { id: currentHouseholdId() },
      data: { homeCertificate: pair.certificate, homeKeyCiphertext: new Uint8Array(key.ciphertext), homeKeyIv: new Uint8Array(key.iv), homeKeyAuthTag: new Uint8Array(key.authTag) },
    });
  }
  return { ...pair, pin: spkiSha256(new X509Certificate(pair.certificate)) };
}

/** The home route, or null while there is none. */
export async function homeRoute(): Promise<ConnectionEndpoint | null> {
  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() } });
  return household?.homeEndpointId ? prisma().connectionEndpoint.findUnique({ where: { id: household.homeEndpointId } }) : null;
}

/** Whether `id` is the home route, which only FamilyFi changes. */
export async function isHomeRoute(id: string): Promise<boolean> {
  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() } });
  return !!household?.homeEndpointId && household.homeEndpointId === id;
}

/**
 * Points the home route at the home network address saved now, making it the first time: on at the
 * home port with the certificate's pin. With no address it keeps the route it has, since phones may
 * still reach it there. Off in demo mode and when the home port is. An address a My domain route
 * already uses is left to that route.
 */
export async function syncHomeRoute(env: NodeJS.ProcessEnv = process.env): Promise<ConnectionEndpoint | null> {
  if (demoModeEnabled()) return null;
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  const current = household.homeEndpointId ? await prisma().connectionEndpoint.findUnique({ where: { id: household.homeEndpointId } }) : null;
  const url = homeRouteUrl(household.homeUrl, homePort(env));
  if (!url) return current;
  const { pin } = await homeCertificate();
  const fields = { url, kind: RouteKind.own, transport: ConnectionTransport.lan, trustMode: ConnectionTrustMode.pinned, spkiSha256: pin, priority: HOME_ROUTE_PRIORITY, enabled: true };
  try {
    if (current) {
      if (current.url === url && current.spkiSha256 === pin && current.enabled) return current;
      return await prisma().connectionEndpoint.update({ where: { id: current.id }, data: fields });
    }
    return await prisma().$transaction(async (db) => {
      const created = await db.connectionEndpoint.create({ data: fields });
      await db.household.update({ where: { id: currentHouseholdId() }, data: { homeEndpointId: created.id } });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return current;
    // coverage-exempt: only a database failure reaches here.
    throw error;
  }
}

/**
 * The home port: the phone-only gateway over HTTPS on every interface, with the home certificate.
 * It answers while there is a home route, and closes every connection unanswered otherwise.
 */
export async function startHomePort(upstreamPort: number, port: number) {
  const { certificate, privateKey } = await homeCertificate();
  let cached: { at: number; open: Promise<boolean> } | null = null;
  // Read at most every five seconds, like the remote-access port.
  const open = () => {
    const now = Date.now();
    if (!cached || now - cached.at >= 5_000) cached = { at: now, open: homeRoute().then((route) => route?.enabled ?? false) };
    return cached.open;
  };
  const gateway = await startPhoneGateway(upstreamPort, { host: "0.0.0.0", port, tls: { cert: certificate, key: privateKey } }, open);
  console.log(`Home port ${gateway.port} serves phones on the home network over HTTPS.`);
  return gateway;
}
