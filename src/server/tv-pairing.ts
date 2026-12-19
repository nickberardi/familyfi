import { lookupBaseUrl } from "./lookup-address";
import { ApiError } from "./http";

/**
 * FamilyFi's side of pairing a TV through the lookup service's mailbox (`src/lib/tv-pairing.ts` has
 * the steps and the crypto; getfamilyfi.com's `lookup/README.md` the service). FamilyFi reads the
 * public key the TV left under its code, and leaves the TV's pairing code there, sealed to that key.
 * Nothing else about the household goes to the service: no name, no address, no key of its own.
 */

const REQUEST_TIMEOUT_MS = 10_000;

let fetchForTests: typeof fetch | null = null;

/** Lets tests stand in for the lookup service. */
export function setTvMailboxFetchForTests(fetchImpl: typeof fetch | null): void {
  fetchForTests = fetchImpl;
}

const NOT_SHOWING = "No TV is showing that code. Check the code on the TV. It shows a new one every 10 minutes.";
const USED = "That TV's code was already used. Wait for the TV to show a new one.";
const UNREACHABLE = "Couldn't reach FamilyFi's lookup service to find the TV. Check FamilyFi is online, then try again.";

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await (fetchForTests ?? fetch)(`${lookupBaseUrl()}${path}`, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw new ApiError(502, "tv_unreachable", UNREACHABLE);
  }
}

/** The public key the TV showing `code` left, or a 404 `tv_code_not_found` when no TV is showing it. */
export async function tvPublicKey(code: string): Promise<string> {
  const response = await call(`/v1/tv/${code}`, { headers: { accept: "application/json" } });
  if (response.status === 404) throw new ApiError(404, "tv_code_not_found", NOT_SHOWING);
  if (!response.ok) throw new ApiError(502, "tv_unreachable", UNREACHABLE);
  const body = (await response.json().catch(() => null)) as { publicKey?: unknown } | null;
  if (typeof body?.publicKey !== "string") throw new ApiError(502, "tv_unreachable", UNREACHABLE);
  return body.publicKey;
}

/** Leaves the sealed pairing code for the TV showing `code`. */
export async function leaveForTv(code: string, sealed: string): Promise<void> {
  const response = await call(`/v1/tv/${code}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ sealed }) });
  if (response.status === 404) throw new ApiError(404, "tv_code_not_found", NOT_SHOWING);
  // Another FamilyFi, or a second press, already paired the TV showing this code.
  if (response.status === 409) throw new ApiError(409, "tv_code_used", USED);
  if (!response.ok) throw new ApiError(502, "tv_unreachable", UNREACHABLE);
}

/**
 * Cancels the code after a parent's No: the TV finds it gone and shows a new one. A code already gone
 * is cancelled too; one with a box is refused, since a Yes already reached the TV.
 */
export async function cancelTvCode(code: string): Promise<void> {
  const response = await call(`/v1/tv/${code}`, { method: "DELETE" });
  // 405: a lookup service from before cancelling; the code then runs out on its own.
  if (response.status === 404 || response.status === 405 || response.ok) return;
  if (response.status === 409) throw new ApiError(409, "tv_code_used", USED);
  throw new ApiError(502, "tv_unreachable", UNREACHABLE);
}
