import { createPublicKey, verify, type KeyObject } from "node:crypto";

/**
 * The JWT Cloudflare Access forwards with each request it lets through (`Cf-Access-Jwt-Assertion`),
 * checked the way Cloudflare asks: signed with one of the team's keys, issued by the team, for the
 * Access application's AUD tag, and not expired. FamilyFi reads it only at the assistant
 * address (src/server/mcp-cloudflare-access.ts), where it is the whole of the assistant's sign-in.
 *
 * The team's keys are fetched from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` and
 * kept an hour. Cloudflare rotates them with notice, so a token signed with a key not yet seen fetches
 * them again, at most once a minute.
 */

export const CLOUDFLARE_ACCESS_JWT_HEADER = "cf-access-jwt-assertion";

export type CloudflareAccessIdentity = { teamDomain: string; subject: string; email: string | null };

export type CloudflareAccessJwtResult = { ok: true; identity: CloudflareAccessIdentity } | { ok: false; reason: string };

const KEYS_TTL_MS = 60 * 60_000;
const REFETCH_MS = 60_000;
const FETCH_TIMEOUT_MS = 5_000;
/** Clock difference allowed for `nbf` and `iat`; `exp` is taken as written. */
const SKEW_S = 60;

type TeamKeys = { keys: Map<string, KeyObject>; fetchedAt: number };

const teams = new Map<string, TeamKeys>();
const lastFetch = new Map<string, number>();
/** A keys fetch under way, by team, which calls arriving meanwhile wait for instead of being refused. */
const inflight = new Map<string, Promise<TeamKeys | null>>();
let fetchKeys: (url: string) => Promise<Response> = (url) => fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });

/** For tests: answer the keys fetch, and forget every key fetched so far. */
export function setCloudflareAccessKeysFetchForTests(fetcher: ((url: string) => Promise<Response>) | null) {
  fetchKeys = fetcher ?? ((url) => fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" }));
  teams.clear();
  lastFetch.clear();
  inflight.clear();
}

function loadKeys(teamDomain: string, now: number): Promise<TeamKeys | null> {
  lastFetch.set(teamDomain, now);
  const loading = fetchTeamKeys(teamDomain, now).finally(() => {
    if (inflight.get(teamDomain) === loading) inflight.delete(teamDomain);
  });
  inflight.set(teamDomain, loading);
  return loading;
}

async function fetchTeamKeys(teamDomain: string, now: number): Promise<TeamKeys | null> {
  try {
    const response = await fetchKeys(`https://${teamDomain}/cdn-cgi/access/certs`);
    if (!response.ok) return null;
    const body = (await response.json()) as { keys?: unknown };
    const keys = new Map<string, KeyObject>();
    for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
      if (!jwk || typeof jwk !== "object" || typeof (jwk as { kid?: unknown }).kid !== "string" || (jwk as { kty?: unknown }).kty !== "RSA") continue;
      try {
        keys.set((jwk as { kid: string }).kid, createPublicKey({ key: jwk as never, format: "jwk" }));
      } catch {
        // A key Node cannot read is one no token is checked against.
      }
    }
    const loaded = { keys, fetchedAt: now };
    teams.set(teamDomain, loaded);
    return loaded;
  } catch {
    return null;
  }
}

/**
 * The team's key with this id: from the last hour's fetch, or fetched again if it is new. Fetches are
 * at most once a minute whatever happens, so a wrong team domain or an unreachable Cloudflare never
 * turns each request into an outbound call. `unreachable` says the keys could not be read at all.
 */
async function teamKey(teamDomain: string, kid: string, now: number): Promise<KeyObject | "unreachable" | null> {
  // A fetch already under way answers this call too: its keys are the newest there are. Awaited only
  // when there is one, so a first call reaches its own fetch before any other call can look.
  const pending = inflight.get(teamDomain);
  if (pending) await pending;
  const mayFetch = () => now - (lastFetch.get(teamDomain) ?? -Infinity) >= REFETCH_MS;
  let cached = teams.get(teamDomain);
  if ((!cached || now - cached.fetchedAt >= KEYS_TTL_MS) && mayFetch()) cached = (await loadKeys(teamDomain, now)) ?? cached;
  if (!cached) return "unreachable";
  const key = cached.keys.get(kid);
  if (key) return key;
  if (!mayFetch()) return null;
  return (await loadKeys(teamDomain, now))?.keys.get(kid) ?? null;
}

function part(segment: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Checks one Cloudflare Access JWT for this team and application; the identity is the team and the token's `sub`. */
export async function verifyCloudflareAccessJwt(token: string | null | undefined, expected: { teamDomain: string; aud: string }, now = Date.now()): Promise<CloudflareAccessJwtResult> {
  const segments = (token ?? "").trim().split(".");
  if (segments.length !== 3 || segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) return { ok: false, reason: "No Cloudflare Access token came with this request." };
  const [headerPart, payloadPart, signaturePart] = segments;
  const header = part(headerPart);
  const payload = part(payloadPart);
  if (!header || !payload) return { ok: false, reason: "The Cloudflare Access token is malformed." };
  if (header.alg !== "RS256" || typeof header.kid !== "string") return { ok: false, reason: "The Cloudflare Access token is not signed the way Cloudflare signs." };
  const key = await teamKey(expected.teamDomain, header.kid, now);
  if (key === "unreachable") return { ok: false, reason: `FamilyFi could not read the team's keys from ${expected.teamDomain}. Check the team domain under Remote access for AI assistants on Pair Agent.` };
  if (!key) return { ok: false, reason: "The Cloudflare Access token is not signed by this team's keys." };
  if (!verify("RSA-SHA256", Buffer.from(`${headerPart}.${payloadPart}`), key, Buffer.from(signaturePart, "base64url"))) {
    return { ok: false, reason: "The Cloudflare Access token's signature does not match." };
  }
  if (payload.iss !== `https://${expected.teamDomain}`) return { ok: false, reason: "The Cloudflare Access token is from another team." };
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(expected.aud)) return { ok: false, reason: "The Cloudflare Access token is for another Cloudflare Access application." };
  const seconds = now / 1000;
  if (typeof payload.exp !== "number" || payload.exp <= seconds) return { ok: false, reason: "The Cloudflare Access token has expired." };
  if (typeof payload.nbf === "number" && payload.nbf > seconds + SKEW_S) return { ok: false, reason: "The Cloudflare Access token is not valid yet." };
  if (typeof payload.iat === "number" && payload.iat > seconds + SKEW_S) return { ok: false, reason: "The Cloudflare Access token is not valid yet." };
  // A service token's JWT has an empty `sub`: it is a machine, not a person who signed in.
  if (typeof payload.sub !== "string" || !payload.sub) return { ok: false, reason: "The Cloudflare Access token names nobody who signed in." };
  return { ok: true, identity: { teamDomain: expected.teamDomain, subject: payload.sub, email: typeof payload.email === "string" ? payload.email : null } };
}
