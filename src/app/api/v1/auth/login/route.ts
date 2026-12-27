import { NextResponse } from "next/server";
import { z } from "zod";
import { say } from "@/i18n/message";
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  authenticate,
  createBrowserSession,
  csrfCookieOptions,
  originAllowed,
  requestIsHttps,
  sessionCookieOptions,
  toPublicSession,
} from "@/server/auth";
import { readBody } from "@/server/guard";
import { clientIp, jsonCaughtError, jsonError } from "@/server/http";
import { TUNNEL_HEADER } from "@/lib/constants";

/** Sign-in is for people in a browser. Phones, Watches and agents join by pairing (`/paired/invites`). */
const Body = z.object({
  username: z.string(),
  password: z.string(),
  client: z.literal("browser").optional(),
});

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return jsonError(request, 403, "forbidden_origin", say("errors.originNotAllowed"));
  }

  const parsed = await readBody(request, Body, say("errors.signInFields"));
  if (!parsed.ok) return parsed.response;

  try {
    // A paired device signs in by pairing, never here. Through remote access nobody signs in here,
    // so the internet cannot test passwords.
    if (request.headers.get(TUNNEL_HEADER) === "tunnel") return jsonError(request, 403, "remote_browser_login", say("errors.signInFromHome"));

    const result = await authenticate(parsed.data.username, parsed.data.password, clientIp(request));
    if (!result.ok) return jsonError(request, result.status, result.code, result.message);

    const issued = await createBrowserSession(result.account, request.headers.get("user-agent"));
    // The password changed, or the account may no longer sign in, since it was checked.
    if (!issued) return jsonError(request, 401, "invalid_credentials", say("errors.signInWrong"));

    const response = NextResponse.json({
      session: toPublicSession({ username: result.account.username, expiresAt: issued.expiresAt, account: result.account }),
    });
    const maxAge = Math.floor((issued.expiresAt.getTime() - Date.now()) / 1000);
    const secure = requestIsHttps(request);
    response.cookies.set(SESSION_COOKIE, issued.raw, sessionCookieOptions(maxAge, secure));
    response.cookies.set(CSRF_COOKIE, issued.csrf, csrfCookieOptions(maxAge, secure));
    return response;
  } catch (error) {
    return jsonCaughtError(request, error);
  }
}
