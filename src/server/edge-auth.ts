/**
 * Cloudflare Access in front of a route the household runs. Cloudflare turns away any request
 * without the route's service token, so phones must carry it: FamilyFi stores the token the
 * operator pastes, encrypted, and hands it only to phones — in the pairing code and in a paired
 * device's signed manifest. It is a second barrier, not a replacement: a request that gets past
 * Cloudflare still needs a paired device and a signed-in account.
 *
 * FamilyFi never holds an old token. Cloudflare keeps the old one valid through a rotation; what
 * FamilyFi records is which version each device was last handed, which the devices list reports.
 */
import { ConnectionTransport, EdgeAuth, RouteKind, type ConnectionEndpoint } from "@prisma/client";
import { decryptSecret, encryptSecret, safeEqual } from "./crypto";
import { prisma } from "./db";

/** Both halves travel as HTTP header values, so only visible ASCII — never whitespace or a line break. */
const HEADER_VALUE = /^[\x21-\x7e]{1,512}$/;

export type ServiceToken = { clientId: string; clientSecret: string };

/** What a phone receives for a protected route. */
export type EdgeCredential = ServiceToken & { endpointId: string; version: number };

export type EdgeTokenInput = { edgeAuth?: EdgeAuth; serviceToken?: ServiceToken };

type EdgeColumns = Pick<
  ConnectionEndpoint,
  "edgeAuth" | "edgeTokenCiphertext" | "edgeTokenIv" | "edgeTokenAuthTag" | "edgeTokenVersion" | "edgeTokenRotatedAt"
>;

type RouteShape = Pick<ConnectionEndpoint, "kind" | "transport"> & EdgeColumns;

export class EdgeAuthError extends Error {
  constructor(
    readonly status: 400 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Only a Cloudflare Tunnel the household runs can sit behind Access; FamilyFi's own tunnels and other transports cannot. */
export function canUseAccess(route: Pick<ConnectionEndpoint, "kind" | "transport">): boolean {
  return route.kind === RouteKind.own && route.transport === ConnectionTransport.cloudflare;
}

/** The stored token, or null when there is none or it can no longer be decrypted (a changed FAMILYFI_ENCRYPTION_KEY). */
export function storedServiceToken(route: EdgeColumns): ServiceToken | null {
  if (route.edgeAuth !== EdgeAuth.serviceToken || !route.edgeTokenCiphertext || !route.edgeTokenIv || !route.edgeTokenAuthTag) return null;
  try {
    const parsed = JSON.parse(
      decryptSecret({ ciphertext: Buffer.from(route.edgeTokenCiphertext), iv: Buffer.from(route.edgeTokenIv), authTag: Buffer.from(route.edgeTokenAuthTag) }),
    ) as Partial<ServiceToken>;
    return typeof parsed.clientId === "string" && typeof parsed.clientSecret === "string" ? { clientId: parsed.clientId, clientSecret: parsed.clientSecret } : null;
  } catch {
    return null;
  }
}

function sameToken(a: ServiceToken, b: ServiceToken): boolean {
  return safeEqual(a.clientId, b.clientId) && safeEqual(a.clientSecret, b.clientSecret);
}

/**
 * The column changes a route create or update makes to its Access token, checked against the
 * route as it will be saved. `cleared` means Access went off, so the delivery records go too.
 * Pasting a different token is a rotation; pasting the same one changes nothing.
 */
export function edgeTokenUpdate(route: RouteShape, input: EdgeTokenInput, now = new Date()): { data: Partial<EdgeColumns>; cleared: boolean } {
  const wantsAccess = input.serviceToken !== undefined || input.edgeAuth === EdgeAuth.serviceToken || (input.edgeAuth === undefined && route.edgeAuth === EdgeAuth.serviceToken);
  if (input.edgeAuth === EdgeAuth.none && input.serviceToken) {
    throw new EdgeAuthError(400, "invalid_request", "Send a service token or turn Cloudflare Access off, not both.");
  }
  if (!wantsAccess) {
    if (route.edgeAuth === EdgeAuth.none) return { data: {}, cleared: false };
    return {
      data: { edgeAuth: EdgeAuth.none, edgeTokenCiphertext: null, edgeTokenIv: null, edgeTokenAuthTag: null, edgeTokenRotatedAt: null },
      cleared: true,
    };
  }
  if (!canUseAccess(route)) {
    throw new EdgeAuthError(409, "access_unsupported", "Only a Cloudflare Tunnel you run can be protected with Cloudflare Access.");
  }
  const current = storedServiceToken(route);
  if (!input.serviceToken) {
    if (current) return { data: {}, cleared: false };
    throw new EdgeAuthError(400, "invalid_request", "Paste the Access service token's Client ID and Client Secret.");
  }
  const token = { clientId: input.serviceToken.clientId.trim(), clientSecret: input.serviceToken.clientSecret.trim() };
  if (!HEADER_VALUE.test(token.clientId) || !HEADER_VALUE.test(token.clientSecret)) {
    throw new EdgeAuthError(400, "invalid_request", "The Client ID and Client Secret must be pasted exactly as Cloudflare shows them, with no spaces.");
  }
  if (current && sameToken(current, token)) return { data: {}, cleared: false };
  const secret = encryptSecret(JSON.stringify(token));
  return {
    data: {
      edgeAuth: EdgeAuth.serviceToken,
      edgeTokenCiphertext: new Uint8Array(secret.ciphertext),
      edgeTokenIv: new Uint8Array(secret.iv),
      edgeTokenAuthTag: new Uint8Array(secret.authTag),
      // The version never goes back, even across Access being turned off, so a phone never mistakes a new token for one it has.
      edgeTokenVersion: route.edgeTokenVersion + 1,
      edgeTokenRotatedAt: current ? now : null,
    },
    cleared: false,
  };
}

/** The tokens phones need for these routes: every protected route among them whose token can be read. */
export function edgeCredentials(routes: readonly (Pick<ConnectionEndpoint, "id"> & EdgeColumns)[]): EdgeCredential[] {
  return routes.flatMap((route) => {
    const token = storedServiceToken(route);
    return token ? [{ endpointId: route.id, version: route.edgeTokenVersion, ...token }] : [];
  });
}

/** Records that a device was handed these tokens, writing only where its version changed. */
export async function recordDelivered(deviceId: string, credentials: readonly EdgeCredential[]): Promise<void> {
  if (!credentials.length) return;
  const held = await prisma().deviceEdgeToken.findMany({ where: { deviceId, endpointId: { in: credentials.map((item) => item.endpointId) } } });
  const now = new Date();
  for (const credential of credentials) {
    if (held.some((row) => row.endpointId === credential.endpointId && row.version === credential.version)) continue;
    await prisma().deviceEdgeToken.upsert({
      where: { deviceId_endpointId: { deviceId, endpointId: credential.endpointId } },
      create: { deviceId, endpointId: credential.endpointId, version: credential.version, fetchedAt: now },
      update: { version: credential.version, fetchedAt: now },
    });
  }
}

/**
 * Where AI assistants reach the MCP address on a route behind Cloudflare Access: a second hostname on the
 * household's own tunnel, behind its own Cloudflare Access application with Managed OAuth. Cloudflare signs the
 * assistant in and forwards a JWT, which FamilyFi checks against the team's keys and the AUD tag
 * (src/server/cloudflare-access-jwt.ts). None of the three is a secret, and phones are never told any of them.
 */
export type Assistant = { url: string; teamDomain: string; aud: string };

type AssistantColumns = Pick<ConnectionEndpoint, "assistantUrl" | "cloudflareAccessTeamDomain" | "cloudflareAccessAud">;

const TEAM_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const AUD_TAG = /^[0-9a-f]{64}$/;

/** The route's assistant address, team domain and AUD tag, or null when none is set. */
export function routeAssistant(route: AssistantColumns): Assistant | null {
  if (!route.assistantUrl || !route.cloudflareAccessTeamDomain || !route.cloudflareAccessAud) return null;
  return { url: route.assistantUrl, teamDomain: route.cloudflareAccessTeamDomain, aud: route.cloudflareAccessAud };
}

/** `team`, `team.cloudflareaccess.com` or its https address, as `team.cloudflareaccess.com`; null when it is none of those. */
export function cloudflareAccessTeamDomain(raw: string): string | null {
  let value = raw.trim().toLowerCase().replace(/\/+$/, "");
  if (value.startsWith("https://")) value = value.slice("https://".length);
  const label = value.endsWith(".cloudflareaccess.com") ? value.slice(0, -".cloudflareaccess.com".length) : value;
  return TEAM_LABEL.test(label) ? `${label}.cloudflareaccess.com` : null;
}

/** An https address with no path, as its origin; null otherwise. */
function assistantOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * The column changes a route create or update makes to its assistant address, checked against the
 * route as it will be saved: `null` clears it, and leaving it out keeps what is there.
 */
export function assistantUpdate(
  route: Pick<ConnectionEndpoint, "kind" | "transport" | "url" | "edgeAuth"> & AssistantColumns,
  input: Assistant | null | undefined,
): Partial<AssistantColumns> {
  if (input === null) return { assistantUrl: null, cloudflareAccessTeamDomain: null, cloudflareAccessAud: null };
  const current = routeAssistant(route);
  if (input === undefined && !current) return {};
  if (!canUseAccess(route)) {
    throw new EdgeAuthError(409, "access_unsupported", "Only a Cloudflare Tunnel you run can let assistants in through Cloudflare Access.");
  }
  // Assistants are let in beside Access, never instead of it.
  if (route.edgeAuth !== EdgeAuth.serviceToken) {
    if (input === undefined) return { assistantUrl: null, cloudflareAccessTeamDomain: null, cloudflareAccessAud: null };
    throw new EdgeAuthError(400, "invalid_request", "Turn on Cloudflare Access for this route before letting assistants in.");
  }
  if (input === undefined) {
    if (new URL(current!.url).host === new URL(route.url).host) throw new EdgeAuthError(400, "invalid_request", "The assistant address must be a different hostname from the route's own.");
    return {};
  }
  const url = assistantOrigin(input.url);
  if (!url) throw new EdgeAuthError(400, "invalid_request", "The assistant address must be an https address with no path, such as https://mcp.example.com.");
  if (new URL(url).host === new URL(route.url).host) throw new EdgeAuthError(400, "invalid_request", "The assistant address must be a different hostname from the route's own.");
  const teamDomain = cloudflareAccessTeamDomain(input.teamDomain);
  if (!teamDomain) throw new EdgeAuthError(400, "invalid_request", "The team domain is your Cloudflare Zero Trust team, such as example.cloudflareaccess.com.");
  const aud = input.aud.trim().toLowerCase();
  if (!AUD_TAG.test(aud)) throw new EdgeAuthError(400, "invalid_request", "The AUD tag is the 64-character Application Audience tag on the Cloudflare Access application's overview.");
  return { assistantUrl: url, cloudflareAccessTeamDomain: teamDomain, cloudflareAccessAud: aud };
}
