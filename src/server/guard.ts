import type { z } from "zod";
import { say, type Message } from "@/i18n/message";
import { requireCsrf, requireSession, type SignedInSession } from "./auth";
import { isAdministrator } from "./connection";
import { withChangeActor } from "./changes";
import { demoLocked } from "./demo";
import { isHomeAssistant } from "./device-scope";
import { jsonCaughtError, jsonError } from "./http";
import { withRequestWords } from "./language";

export async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: jsonError(request, 400, "invalid_json", say("errors.jsonBody")) };
  }
}

/** A request's JSON body, checked against its schema; `message` is what the caller reads when it does not fit. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>, message: Message | string): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const body = await readJson(request);
  if (!body.ok) return body;
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) return { ok: false, response: jsonError(request, 400, "invalid_request", message) };
  return { ok: true, data: parsed.data };
}

type Handler = (session: SignedInSession) => Promise<Response>;

/** Which requests must carry the CSRF token, and whether the caller must be an administrator. */
type Checks = { csrf: "never" | "always" | "writes"; administrator: boolean };

/**
 * `demoLock` refuses the request in the shared demo, once the caller has passed the guard's own checks.
 * `homeAssistant` lets Home Assistant through an administrator's guard, acting as the administrator
 * who connected it, on the few routes that name it (answering asks, installing updates).
 */
type Options = { demoLock?: boolean; homeAssistant?: boolean };

async function guarded(request: Request, checks: Checks & Options, handler: Handler): Promise<Response> {
  try {
    const { session, error } = await requireSession(request);
    if (error || !session) return error!;
    // Reads carry no CSRF risk, and the browser client only sends the header on writes.
    const safe = request.method === "GET" || request.method === "HEAD";
    const csrf = checks.csrf === "never" || (checks.csrf === "writes" && safe) ? null : await requireCsrf(request);
    if (csrf) return csrf;
    if (checks.administrator && !isAdministrator(session) && !(checks.homeAssistant && isHomeAssistantSession(session))) return jsonError(request, 403, "administrator_required", say("errors.administratorRequired"));
    const locked = checks.demoLock ? demoLocked() : null;
    if (locked) throw locked;
    return await withChangeActor({ accountId: session.accountId, deviceId: session.deviceId }, () => withRequestWords(request, () => handler(session)));
  } catch (error) {
    return jsonCaughtError(request, error);
  }
}

/** Home Assistant, acting as the administrator who connected it (it pairs as no one else). */
function isHomeAssistantSession(session: SignedInSession): boolean {
  return isHomeAssistant(session.device) && session.account?.isAdmin === true;
}

export function withSession(request: Request, handler: Handler, options: Options = {}): Promise<Response> {
  return guarded(request, { csrf: "never", administrator: false, ...options }, handler);
}

export function withMutation(request: Request, handler: Handler, options: Options = {}): Promise<Response> {
  return guarded(request, { csrf: "always", administrator: false, ...options }, handler);
}

export function withAdmin(request: Request, handler: Handler, options: Options = {}): Promise<Response> {
  return guarded(request, { csrf: "writes", administrator: true, ...options }, handler);
}
