import { z } from "zod";
import { say } from "@/i18n/message";
import { TUNNEL_HEADER } from "@/lib/constants";
import { originAllowed, refreshSession, toPublicSession } from "@/server/auth";
import { namedAppVersion } from "@/server/device-token";
import { homeNetworkAddress } from "@/server/paired-network";
import { readBody } from "@/server/guard";
import { jsonCaughtError, jsonError } from "@/server/http";

/** `appVersion` is optional, so a client not yet updated still refreshes; an unreadable one is ignored. */
const Body = z.object({ refreshToken: z.string().min(1), appVersion: z.unknown().optional() });

/** A paired device trades its refresh token for a new access token and refresh token. */
export async function POST(request: Request) {
  if (!originAllowed(request)) return jsonError(request, 403, "forbidden_origin", say("errors.originNotAllowed"));
  const parsed = await readBody(request, Body, say("errors.refreshTokenRequired"));
  if (!parsed.ok) return parsed.response;
  try {
    const result = await refreshSession(parsed.data.refreshToken, {
      tunnelled: request.headers.get(TUNNEL_HEADER) === "tunnel",
      appVersion: namedAppVersion(parsed.data.appVersion),
      address: homeNetworkAddress(request),
    });
    if (!result.ok) return jsonError(request, 403, result.code, result.message);
    return Response.json({
      session: toPublicSession(result.session),
      token: result.token,
      tokenType: "Bearer", // not shown: an HTTP header
      refreshToken: result.refreshToken,
      refreshExpiresAt: result.refreshExpiresAt.toISOString(),
    });
  } catch (error) {
    return jsonCaughtError(request, error);
  }
}
