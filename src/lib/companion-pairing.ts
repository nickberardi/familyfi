/**
 * Pairing a phone with a household, one explicit step at a time, each with familyfi's shared checks
 * (`pairing-code.ts`, `companion-trust.ts`), over any companion's transport:
 *
 * 1. Read the code, scanned or pasted. Nothing touches the network for a code that fails.
 * 2. Ask the route in the code who it is, and check the identity against the code's fingerprint.
 *    Then ask it which API it speaks (`api-compat.ts`): a server this app can't read, or one that no
 *    longer serves it, stops pairing here, before the code is spent.
 * 3. Only when the person confirms ("Trust this household"), spend the code. Pairing is the sign-in:
 *    the claim signs the phone in as the adult the invite names, and returns its session and a
 *    manifest, which must be signed by the key just checked, name the same household, and include
 *    the route the phone paired over. There is no password and no device credential.
 */
import type { PlainKey, Words } from "@/i18n/words";
import { ApiError, TransportError, type ApiRequest } from "./api-client";
import { ApiMismatchError, apiCompatibility, type HealthVersions } from "./api-compat";
import type { ErrorReason } from "./error-text";
import { companionOfflineGuard, type HouseholdState } from "./household-store";
import {
  mergeEdgeCredentials,
  requireEndpoint,
  verifyIdentity,
  verifyManifest,
  type ConnectionIdentity,
  type EndpointCredential,
  type EndpointManifest,
  TrustError,
} from "./companion-trust";
import type { ClientType } from "./client-type";
import { createCompanionRequest, type Transport } from "./companion-request";
import { isHomeNetworkRoute } from "./connection-ways";
import { PairingCodeError, parsePairingCode, type PairingCode } from "./pairing-code";
import type { ConnectionRoute, Session } from "./types";

/** What a paired phone keeps about its household, once its identity and signed manifest checked out. */
export type ConnectionProfile = {
  instanceId: string;
  householdName: string;
  keyFingerprint: string;
  /** The household's Ed25519 public key (JWK `x`), which every later manifest must be signed by. */
  publicKeyX: string;
  /** This phone's paired device, which "Unpair this phone" revokes. */
  deviceId: string;
  endpoints: ConnectionRoute[];
  /**
   * The newest signed sequence the phone has verified, from a refresh or a lookup; a looked-up list must
   * be newer, so the lookup service can't hand back a list the household replaced. Absent from an older
   * server's.
   */
  sequence?: number | null;
  /** Where to look the household up when no route answers; absent while it publishes none. */
  lookup?: string | null;
};

/** A signed-in phone's session: its one-hour bearer and the rotating refresh token that renews it. */
export type StoredSession = { token: string; session: Session; refreshToken: string | null };

export const PAIRING_UNREACHABLE: PlainKey = "connect.pairingUnreachable";

/** What to show when a pairing step fails: the check's own message, the server's, or that it could not be reached. */
export function pairingErrorMessage(error: unknown, { t }: Words): string {
  if (error instanceof PairingCodeError || error instanceof TrustError || error instanceof ApiMismatchError) return t(error.reason);
  if (error instanceof ApiError) return error.message;
  if (error instanceof TransportError) return t(PAIRING_UNREACHABLE);
  return error instanceof Error ? error.message : String(error);
}

/**
 * Android 17 puts connections to the local network behind a runtime permission (Nearby devices).
 * A household reached only over the internet works without it; one with a home-network route may not.
 */
export const LOCAL_NETWORK_DENIED: PlainKey = "connect.localNetworkDenied";
export const LOCAL_NETWORK_OFF: PlainKey = "connect.localNetworkOff";
export const ROUTES_UNREACHABLE: PlainKey = "connect.routesUnreachable";

/** Whether reaching this household may need local network access: it has an enabled home-network route. */
export function needsLocalNetwork(routes: readonly Pick<ConnectionRoute, "enabled" | "transport">[]): boolean {
  return routes.some((route) => route.enabled && route.transport === "lan");
}

/** What a failed pairing step says, and whether Settings can fix it (local network access was refused). */
export function pairingFailure(error: unknown, localNetwork: boolean, words: Words): { message: string; settings: boolean } {
  if (!localNetwork && error instanceof TransportError) return { message: words.t(LOCAL_NETWORK_DENIED), settings: true };
  return { message: pairingErrorMessage(error, words), settings: false };
}

/** A failed check of the signed routes (the phone's Connection screen). */
export function routeCheckError(error: unknown, { t }: Words): string {
  if (error instanceof TransportError) return t(ROUTES_UNREACHABLE);
  if (error instanceof PairingCodeError || error instanceof TrustError) return t(error.reason);
  return error instanceof Error ? error.message : String(error);
}

/**
 * The store's error as a companion shows it, chosen by its kind: a message about the connection in the
 * language on screen, and the permission's while it is off and may be why the household is unreachable.
 */
export function companionStaleMessage({ error, errorKind }: Pick<HouseholdState, "error" | "errorKind">, localNetwork: boolean, words: Words): string {
  if (errorKind === "stale" && !localNetwork) return words.t(LOCAL_NETWORK_OFF);
  if (errorKind === null || errorKind === "load") return error;
  return companionOfflineGuard(words)[errorKind];
}

/**
 * The clients that pair with a code: the FamilyFi app and FamilyFi Me on a child's phone, which scan or
 * paste it, and FamilyFi Me on a TV, which takes it from the lookup service's mailbox (`tv-pairing.ts`).
 */
export type PairingClient = Extract<ClientType, "app" | "me" | "me-tv">;

/** A code made for the other client, worded for the one that read it. */
export const PAIRING_CODE_OTHER_CLIENT: Record<PairingClient, ErrorReason> = {
  app: "connect.codeOtherApp",
  me: "connect.codeOtherMe",
  "me-tv": "connect.codeOtherTv",
};

/** A household that verified but is not yet trusted: it holds the unspent code, so it lives only in memory. */
export type PendingEnrollment = { code: PairingCode; identity: ConnectionIdentity };

/** Requests over the code's own route, before any manifest exists. */
function codeRequest(transport: Transport, code: PairingCode, words: () => Words): ApiRequest {
  const credentials: EndpointCredential[] = code.edgeCredential
    ? [{ ...code.edgeCredential, endpointId: code.endpoint.id }]
    : [];
  return createCompanionRequest(transport, { routes: () => [code.endpoint], edgeCredentials: () => credentials, words });
}

/**
 * Steps 1 and 2: read the code, verify who answers at its route, and that this app and it can read
 * each other. Throws a PairingCodeError, TrustError, ApiMismatchError or transport error. A health
 * read that fails decides nothing, as in the household store. `words` is asked when a request fails.
 */
export async function verifyHousehold(transport: Transport, text: string, client: PairingClient = "app", words: () => Words): Promise<PendingEnrollment> {
  const code = parsePairingCode(text);
  // A code admits one client type, and spending it makes a device of that type: FamilyFi Me must never
  // become an administrator's app on a child's phone, nor the app a child's phone. A code from before
  // API 2.0.0 names none, and only the app's existed then.
  const admits = code.clientType ?? "app";
  const request = codeRequest(transport, code, words);
  const compatible = async () => {
    const health = await request<HealthVersions>(`/api/v1/health?clientType=${client}`).catch(() => null);
    const compatibility = health ? apiCompatibility(health) : null;
    if (compatibility && compatibility.status !== "ok") throw new ApiMismatchError(compatibility);
  };
  if (admits !== client) {
    // A code that names no client type comes from a server older than any FamilyFi Me reads, which
    // has no Pair FamilyFi Me to send the parent to: say the server needs an update instead.
    if (code.clientType == null) await compatible();
    throw new PairingCodeError(PAIRING_CODE_OTHER_CLIENT[client]);
  }
  const identity = await request<ConnectionIdentity>("/api/v1/connection/identity");
  verifyIdentity(identity, code.keyFingerprint);
  await compatible();
  return { code, identity };
}

/** What a claim answers (`POST /api/v1/paired/invites/{id}/claim`), every client the same way. */
export type ClaimResponse = {
  device: { id: string; displayName: string };
  session: Session;
  token: string;
  refreshToken: string;
  refreshExpiresAt: string;
  connection: { manifest: EndpointManifest };
};

/**
 * Step 3: spend the code, which signs the phone in. Called only from the explicit trust action.
 * The code's `pairingId` is the invite's id. `words` as in `verifyHousehold`.
 */
export async function claimHousehold(
  transport: Transport,
  pending: PendingEnrollment,
  deviceName: string,
  appVersion: string | null | undefined,
  words: () => Words,
): Promise<{ profile: ConnectionProfile; edgeCredentials: EndpointCredential[]; session: StoredSession }> {
  const { code, identity } = pending;
  const claim = await codeRequest(transport, code, words)<ClaimResponse>(
    `/api/v1/paired/invites/${encodeURIComponent(code.pairingId)}/claim`,
    {
      method: "POST",
      // The app version rides in the tokens the claim returns, so the household knows what each device runs.
      body: { token: code.token, deviceName, ...(appVersion ? { appVersion } : {}) },
    },
  );
  const manifest = verifyManifest(claim.connection.manifest, identity.publicKey.x, identity.instanceId);
  requireEndpoint(manifest, code.endpoint.url);
  return {
    profile: {
      instanceId: identity.instanceId,
      householdName: identity.householdName,
      keyFingerprint: identity.keyFingerprint,
      publicKeyX: identity.publicKey.x,
      deviceId: claim.device.id,
      endpoints: manifest.endpoints,
      ...lookupFields(manifest.sequence, manifest.lookup),
    },
    edgeCredentials: manifest.edgeCredentials,
    session: { token: claim.token, session: claim.session, refreshToken: claim.refreshToken },
  };
}

/**
 * Trades a refresh token for a new bearer and refresh token (`POST /api/v1/auth/refresh`). The
 * request carries no bearer: the refresh token is the credential. A refused token throws `ApiError`.
 */
export async function renewPaired(request: ApiRequest, refreshToken: string, appVersion?: string | null): Promise<StoredSession> {
  const result = await request<{ session: Session; token: string; refreshToken: string }>("/api/v1/auth/refresh", {
    method: "POST",
    body: { refreshToken, ...(appVersion ? { appVersion } : {}) },
  });
  return { token: result.token, session: result.session, refreshToken: result.refreshToken };
}

/**
 * Re-reads the household's routes (`GET /api/v1/connection`) and keeps them only when the manifest
 * is signed by the key the phone already trusts; Access tokens only move up in version.
 */
export async function refreshRoutes(
  request: ApiRequest,
  profile: ConnectionProfile,
  held: EndpointCredential[],
): Promise<{ profile: ConnectionProfile; edgeCredentials: EndpointCredential[] }> {
  const connection = await request<{ endpointManifest: EndpointManifest }>("/api/v1/connection");
  const manifest = verifyManifest(connection.endpointManifest, profile.publicKeyX, profile.instanceId);
  const next: ConnectionProfile = { ...profile, endpoints: manifest.endpoints };
  delete next.sequence;
  delete next.lookup;
  return {
    // The newest sequence the phone has verified, never an older one: a lookup copy is taken only when
    // it is newer than this, so the lookup service can't hand back a list the household replaced.
    profile: { ...next, ...lookupFields(newest(profile.sequence, manifest.sequence), manifest.lookup) },
    edgeCredentials: mergeEdgeCredentials(held, manifest.edgeCredentials),
  };
}

function newest(held: number | null | undefined, signed: number | null | undefined): number | null {
  if (held == null) return signed ?? null;
  return signed == null ? held : Math.max(held, signed);
}

/** A profile's lookup fields, left out when the manifest had none, as an older server's has not. */
function lookupFields(sequence: number | null | undefined, lookup: string | null | undefined): Pick<ConnectionProfile, "sequence" | "lookup"> {
  return { ...(sequence != null ? { sequence } : {}), ...(lookup ? { lookup } : {}) };
}

/** How long a lookup waits for FamilyFi's lookup service. */
const LOOKUP_TIMEOUT_MS = 10_000;

/**
 * Asks FamilyFi's lookup service for the household's routes, when none it holds answers (a quick
 * tunnel's address changed with a restart, or the household moved to a new domain). The service is
 * only a mailbox: the answer counts only when the key saved at pairing signed it, it names this
 * household, and it is newer than what the phone holds. Its copy has no home-network routes or Access
 * tokens, so the phone keeps the ones it has. Null when there is nothing newer; throws when the service
 * can't be reached or the copy fails its checks.
 */
export async function lookupRoutes(
  transport: Transport,
  profile: ConnectionProfile,
  held: EndpointCredential[],
): Promise<{ profile: ConnectionProfile; edgeCredentials: EndpointCredential[] } | null> {
  if (!profile.lookup) return null;
  const response = await transport({
    url: profile.lookup,
    method: "GET",
    headers: { Accept: "application/json" },
    trustMode: "system",
    pin: null,
    timeoutMs: LOOKUP_TIMEOUT_MS,
  });
  if (response.status !== 200) return null;
  const body = JSON.parse(response.body) as { manifest?: EndpointManifest } | null;
  if (!body?.manifest) return null;
  const manifest = verifyManifest(body.manifest, profile.publicKeyX, profile.instanceId, { withoutCredentials: true });
  if (manifest.sequence == null || manifest.sequence <= (profile.sequence ?? 0)) return null;
  // The copy leaves out home-network routes (the home route, and any on a private address), so the
  // phone keeps the ones it holds. A public route it held, such as an old domain, the copy replaces.
  const home = profile.endpoints.filter((route) => isHomeNetworkRoute(route) && !manifest.endpoints.some((found) => found.id === route.id));
  return {
    profile: { ...profile, endpoints: [...manifest.endpoints, ...home], ...lookupFields(manifest.sequence, manifest.lookup ?? profile.lookup) },
    edgeCredentials: mergeEdgeCredentials(held, manifest.edgeCredentials),
  };
}
