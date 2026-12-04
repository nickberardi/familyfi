import { z } from "zod";
import { HOME_HEADER, TUNNEL_HEADER } from "@/lib/constants";
import { namedAppVersion } from "@/server/device-token";
import { readBody } from "@/server/guard";
import { jsonError } from "@/server/http";
import { claimInviteFrom } from "@/server/pairing";
import { homeNetworkAddress, noteClaimAddress } from "@/server/paired-network";

/** `appVersion` is optional while apps before 2.0, which never send it, still pair; an unreadable one is ignored. */
const Body = z.object({ token: z.string().min(1), deviceName: z.string().trim().min(1).max(80), appVersion: z.unknown().optional() });
type Ctx = { params: Promise<{ id: string }> };

/** Joins with an invite's single-use code. Every client gets the same answer: its device, bearer and refresh token. */
export async function POST(request: Request, context: Ctx) {
  const parsed = await readBody(request, Body, "The invite's token and a device name are required.");
  if (!parsed.ok) return parsed.response;
  const { id } = await context.params;
  const joined = await claimInviteFrom({
    id,
    token: parsed.data.token,
    displayName: parsed.data.deviceName,
    appVersion: namedAppVersion(parsed.data.appVersion),
    userAgent: request.headers.get("user-agent"),
    tunnelled: request.headers.get(TUNNEL_HEADER) === "tunnel",
    home: request.headers.get(HOME_HEADER) === "1",
  });
  if (!joined.ok) return jsonError(joined.status, joined.code, joined.message);
  // Paired from the home network: which device on it this is.
  await noteClaimAddress(joined.claim.device.id, homeNetworkAddress(request));
  return Response.json(joined.claim);
}
