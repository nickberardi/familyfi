import type { z } from "zod";
import { say, type Message } from "@/i18n/message";
import { requireCsrf, requireSession, type SignedInSession } from "./auth";
import { isAdministrator } from "./connection";
import { withChangeActor } from "./changes";
import { demoLocked } from "./demo";
import { isAppWatch, isHomeAssistant } from "./device-scope";
import { bodyTooLarge, jsonCaughtError, jsonError, readText } from "./http";
import { withRequestWords } from "./language";

export async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    const text = await readText(request);
    if (text === null) return { ok: false, response: bodyTooLarge(request) };
    return { ok: true, value: JSON.parse(text) };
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
 * who connected it, on the few routes that name it (answering asks, installing updates). `watch` lets
 * the app's Watch through it in the same way, on the one route that names it (answering asks).
 */
type Options = { demoLock?: boolean; homeAssistant?: boolean; watch?: boolean };

async function guarded(request: Request, checks: Checks & Options, handler: Handler): Promise<Response> {
  try {
    const { session, error } = await requireSession(request);
    if (error || !session) return error!;
    // Reads carry no CSRF risk, and the browser client only sends the header on writes.
    const safe = request.method === "GET" || request.method === "HEAD";
    const csrf = checks.csrf === "never" || (checks.csrf === "writes" && safe) ? null : await requireCsrf(request);
    if (csrf) return csrf;
    if (checks.administrator && !isAdministrator(session) && !namedDevice(session, checks)) return jsonError(request, 403, "administrator_required", say("errors.administratorRequired"));
    const locked = checks.demoLock ? demoLocked() : null;
    if (locked) throw locked;
    return await withChangeActor({ accountId: session.accountId, deviceId: session.deviceId }, () => withRequestWords(request, () => handler(session)));
  } catch (error) {
    return jsonCaughtError(request, error);
  }
}

/** A device the route names, acting as the administrator it is signed in for: Home Assistant (`homeAssistant`) or the app's Watch (`watch`). */
function namedDevice(session: SignedInSession, named: Options): boolean {
  if (session.account?.isAdmin !== true) return false;
  return (named.homeAssistant === true && isHomeAssistant(session.device)) || (named.watch === true && isAppWatch(session.device));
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
