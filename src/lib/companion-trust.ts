import { ENGLISH } from "@/i18n/english";
import type { PlainKey } from "@/i18n/words";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { base64UrlDecode, base64UrlEncode, utf8Decode } from "./base64url";
import { isEdgeHeaderValue, isServerOrigin, SPKI_PIN, type EdgeCredential } from "./pairing-code";
import type { ConnectionRoute } from "./types";

/**
 * How a companion (a paired phone) decides to trust a household, and which of its routes to use.
 * Nothing is trusted until it verifies: an identity whose fingerprint is not the hash of its key, or
 * that disagrees with the pairing code, is refused; a route list counts only when the household's
 * key signed it. See docs/api.md, "Companion connection and HTTPS".
 */

/** What `GET /api/v1/connection/identity` returns. */
export type ConnectionIdentity = {
  protocolVersion: number;
  householdName: string;
  instanceId: string;
  publicKey: { kty: "OKP"; crv: "Ed25519"; x: string };
  keyFingerprint: string;
};

/** The signed route list, as the claim and `GET /api/v1/connection` return it. */
export type EndpointManifest = { signedPayload: string; signature: string };

/** An Access credential bound to one route of a manifest. */
export type EndpointCredential = EdgeCredential & { endpointId: string };

export type VerifiedManifest = {
  endpoints: ConnectionRoute[];
  edgeCredentials: EndpointCredential[];
  /** When the household signed it, larger for every newer manifest; null from a server before API 2.2.2. */
  sequence?: number | null;
  /** Where to look the household up when no route answers (`lookupRoutes`); null while it publishes none. */
  lookup?: string | null;
};

/** `reason` is what a screen says, in its own language; the error's own message is the English. */
export class TrustError extends Error {
  constructor(readonly reason: PlainKey) {
    super(ENGLISH.t(reason));
    this.name = "TrustError";
  }
}

export const IDENTITY_FINGERPRINT_INVALID: PlainKey = "connect.trustFingerprint";
export const IDENTITY_MISMATCH: PlainKey = "connect.trustMismatch";
export const MANIFEST_SIGNATURE_INVALID: PlainKey = "connect.trustSignature";
export const MANIFEST_WRONG_HOUSEHOLD: PlainKey = "connect.trustWrongHousehold";
export const MANIFEST_MISSING_ENDPOINT: PlainKey = "connect.trustMissingRoute";
export const EDGE_CREDENTIAL_INVALID: PlainKey = "connect.trustCredential";

/** base64url SHA-256 of some bytes: a key fingerprint or a certificate pin. */
export function sha256Base64Url(bytes: Uint8Array): string {
  return base64UrlEncode(sha256(bytes));
}

/**
 * The household's fingerprint must be the hash of the key it presents, and the one the pairing code
 * committed to. No instance id is compared: the fingerprint binds the household key, and the
 * claim's manifest, signed by that key, carries the instance id.
 */
export function verifyIdentity(identity: Pick<ConnectionIdentity, "keyFingerprint" | "publicKey">, expectedFingerprint: string): void {
  const key = base64UrlDecode(identity.publicKey.x);
  if (!key || key.length !== 32 || identity.keyFingerprint !== sha256Base64Url(key)) throw new TrustError(IDENTITY_FINGERPRINT_INVALID);
  if (identity.keyFingerprint !== expectedFingerprint) throw new TrustError(IDENTITY_MISMATCH);
}

/**
 * Checks a manifest's Ed25519 signature with the household's key, that it names this household, and
 * that every route and credential in it is well formed. Returns what it signed; the unsigned copies
 * of `instanceId` and `endpoints` beside it in a response are never read.
 */
/**
 * `withoutCredentials` is for the lookup service's copy, which carries no Access tokens by design:
 * a route behind Access may then come without one, and the phone uses the token it already holds.
 */
export function verifyManifest(manifest: EndpointManifest, publicKeyX: string, instanceId: string, options: { withoutCredentials?: boolean } = {}): VerifiedManifest {
  const payload = base64UrlDecode(manifest.signedPayload);
  const signature = base64UrlDecode(manifest.signature);
  const key = base64UrlDecode(publicKeyX);
  let valid = false;
  try {
    valid = !!payload && !!signature && !!key && ed25519.verify(signature, payload, key);
  } catch {
    valid = false;
  }
  if (!valid) throw new TrustError(MANIFEST_SIGNATURE_INVALID);

  let body: { instanceId?: unknown; endpoints?: unknown; edgeCredentials?: unknown; sequence?: unknown; lookup?: unknown };
  try {
    body = JSON.parse(utf8Decode(payload!) ?? "");
  } catch {
    throw new TrustError(MANIFEST_SIGNATURE_INVALID);
  }
  if (body.instanceId !== instanceId) throw new TrustError(MANIFEST_WRONG_HOUSEHOLD);
  if (!Array.isArray(body.endpoints) || (body.edgeCredentials !== undefined && !Array.isArray(body.edgeCredentials))) {
    throw new TrustError(EDGE_CREDENTIAL_INVALID);
  }
  const verified = { endpoints: body.endpoints as ConnectionRoute[], edgeCredentials: (body.edgeCredentials ?? []) as EndpointCredential[] };
  if (options.withoutCredentials && verified.edgeCredentials.length > 0) throw new TrustError(EDGE_CREDENTIAL_INVALID);
  validateManifest(verified, options);
  // Unknown or malformed, they are left out: a manifest without them is one from an older server.
  const sequence = typeof body.sequence === "number" && Number.isSafeInteger(body.sequence) && body.sequence > 0 ? body.sequence : null;
  const lookup = typeof body.lookup === "string" && isLookupAddress(body.lookup) ? body.lookup : null;
  return { ...verified, sequence, lookup };
}

/** A lookup address is HTTPS, with a path and nothing else: no credentials, query or fragment. */
export function isLookupAddress(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "" && url.search === "" && url.hash === "";
}

/**
 * Every route an HTTPS origin with a known trust mode, a pinned route with a well-formed pin, ids
 * unique, and each route's Access credential matching its binding.
 */
export function validateManifest({ endpoints, edgeCredentials }: VerifiedManifest, options: { withoutCredentials?: boolean } = {}): void {
  const ids = new Set(endpoints.map((endpoint) => endpoint.id));
  const bound = new Set(edgeCredentials.map((credential) => credential.endpointId));
  if (ids.size !== endpoints.length || bound.size !== edgeCredentials.length) throw new TrustError(EDGE_CREDENTIAL_INVALID);
  for (const endpoint of endpoints) {
    if (typeof endpoint.url !== "string" || !isServerOrigin(endpoint.url)) throw new TrustError(EDGE_CREDENTIAL_INVALID);
    if (typeof endpoint.enabled !== "boolean") throw new TrustError(EDGE_CREDENTIAL_INVALID);
    if (endpoint.trustMode === "pinned" ? typeof endpoint.spkiSha256 !== "string" || !SPKI_PIN.test(endpoint.spkiSha256) : endpoint.trustMode !== "system") {
      throw new TrustError(EDGE_CREDENTIAL_INVALID);
    }
    validateEdgeCredential(edgeCredentials.find((credential) => credential.endpointId === endpoint.id) ?? null, endpoint, options);
  }
  if (!edgeCredentials.every((credential) => ids.has(credential.endpointId))) throw new TrustError(EDGE_CREDENTIAL_INVALID);
}

/**
 * A route without Access carries no credential and no token version. A route behind Access is a
 * system-trusted Cloudflare route whose credential has the route's current version and printable
 * header values.
 */
export function validateEdgeCredential(credential: EdgeCredential | null, endpoint: ConnectionRoute, options: { withoutCredentials?: boolean } = {}): void {
  if (endpoint.edgeAuth === "none") {
    if (credential !== null || endpoint.edgeTokenVersion !== null) throw new TrustError(EDGE_CREDENTIAL_INVALID);
    return;
  }
  if (
    endpoint.transport !== "cloudflare" ||
    endpoint.trustMode !== "system" ||
    !endpoint.enabled ||
    !isServerOrigin(endpoint.url) ||
    !(typeof endpoint.edgeTokenVersion === "number" && endpoint.edgeTokenVersion > 0)
  ) {
    throw new TrustError(EDGE_CREDENTIAL_INVALID);
  }
  if (!credential && options.withoutCredentials) return;
  if (
    !credential ||
    credential.version !== endpoint.edgeTokenVersion ||
    !isEdgeHeaderValue(credential.clientId) ||
    !isEdgeHeaderValue(credential.clientSecret)
  ) {
    throw new TrustError(EDGE_CREDENTIAL_INVALID);
  }
}

/** Throws unless the route the phone paired over is in the signed manifest, by origin. */
export function requireEndpoint(manifest: VerifiedManifest, url: string): void {
  if (!manifest.endpoints.some((endpoint) => endpoint.url === url)) throw new TrustError(MANIFEST_MISSING_ENDPOINT);
}

/**
 * The routes to try, best first: the enabled ones, in the manifest's order, which the server sorts
 * by priority and then creation (`src/server/connection.ts`), as the web's route list shows them.
 */
export function candidateRoutes(endpoints: ConnectionRoute[]): ConnectionRoute[] {
  return endpoints.filter((endpoint) => endpoint.enabled);
}

/**
 * The Access credentials to keep after a verified manifest: a route's token is replaced only by a
 * higher version, and a version once seen always means the same token. Throws when a manifest
 * repeats a version with a different token, or offers a lower one.
 */
export function mergeEdgeCredentials(held: EndpointCredential[], incoming: EndpointCredential[]): EndpointCredential[] {
  const next = new Map(held.map((credential) => [credential.endpointId, credential]));
  for (const credential of incoming) {
    const current = next.get(credential.endpointId);
    if (current) {
      if (credential.version < current.version) throw new TrustError(EDGE_CREDENTIAL_INVALID);
      if (credential.version === current.version && (credential.clientId !== current.clientId || credential.clientSecret !== current.clientSecret)) {
        throw new TrustError(EDGE_CREDENTIAL_INVALID);
      }
    }
    next.set(credential.endpointId, credential);
  }
  return [...next.values()];
}

/** The Access headers for a request to a route, or none: only to that route's origin, and only at its current token version. */
export function edgeHeaders(endpoint: ConnectionRoute, credentials: EndpointCredential[]): Record<string, string> {
  if (endpoint.edgeAuth !== "serviceToken") return {};
  const credential = credentials.find((item) => item.endpointId === endpoint.id && item.version === endpoint.edgeTokenVersion);
  return credential ? { "CF-Access-Client-Id": credential.clientId, "CF-Access-Client-Secret": credential.clientSecret } : {};
}

/** Statuses an edge in front of FamilyFi answers when it can't reach home: Cloudflare's 530 is a tunnel it no longer knows. */
const EDGE_ORIGIN_DOWN = new Set([502, 503, 504, 530]);

function isFamilyfiError(body: unknown): boolean {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null | undefined)?.error;
  return !!error && typeof error.code === "string" && typeof error.message === "string";
}

/**
 * Whether a response came from an edge in front of FamilyFi rather than FamilyFi: Cloudflare Access's
 * redirect to its sign-in, a 401 or 403 without FamilyFi's `{ error: { code, message } }` body, or a
 * gateway status without it (a quick tunnel's old address after a restart answers 530). Such a route
 * is unavailable: fail over, and never sign out.
 */
export function isEdgeUnavailable(response: { status: number; location?: string | null; body?: unknown }): boolean {
  if (EDGE_ORIGIN_DOWN.has(response.status)) return !isFamilyfiError(response.body);
  if (response.status >= 300 && response.status < 400) {
    try {
      return !!response.location && new URL(response.location).hostname.endsWith(".cloudflareaccess.com");
    } catch {
      return false;
    }
  }
  if (response.status !== 401 && response.status !== 403) return false;
  return !isFamilyfiError(response.body);
}
