import { z } from "zod";
import { AGENT_SCOPE_VALUES } from "@/lib/client-type";
import { TUNNEL_HEADER } from "@/lib/constants";
import { requestOrigin } from "@/server/auth";
import { readBody, readJson, withAdmin, withMutation } from "@/server/guard";
import { jsonError } from "@/server/http";
import { claimCompanion, claimMeWatch, companionHost, inviteDevice, meWatchHost } from "@/server/pairing";

const Name = z.string().trim().min(1).max(80);
// Strict, so a `scope` on an app's invite is refused rather than dropped: an invite always pairs the whole app.
const Invite = z.discriminatedUnion("clientType", [
  z.object({ clientType: z.literal("app"), displayName: Name, endpointId: z.string().min(1), accountId: z.string().min(1).optional(), replacesDeviceId: z.string().min(1).optional() }).strict(),
  z.object({ clientType: z.literal("me"), displayName: Name, endpointId: z.string().min(1), personId: z.string().min(1) }).strict(),
  // A TV pairs by the short code it shows and the check number the parent saw on it, over the route it names or else the home route; the answer carries no code (src/lib/tv-pairing.ts).
  z.object({ clientType: z.literal("me-tv"), displayName: Name, groupId: z.string().min(1), tvCode: z.string().trim().min(1).max(64), check: z.string().regex(/^\d{4}$/), endpointId: z.string().min(1).optional() }).strict(),
  z.object({ clientType: z.literal("agent"), displayName: Name, scope: z.enum(AGENT_SCOPE_VALUES) }).strict(),
  // Home Assistant holds one scope, so an invite may name it or leave it out.
  z.object({ clientType: z.literal("home-assistant"), displayName: Name.optional(), scope: z.literal("home-assistant:full").optional() }).strict(),
]);
const Companion = z.object({ clientType: z.enum(["app-watch", "app-controls"]), clientId: z.string().uuid(), displayName: Name.optional() }).strict();
const MeWatch = z.object({ clientType: z.literal("me-watch"), clientId: z.string().uuid(), displayName: Name.optional() }).strict();

/**
 * Invite a device to join. An administrator invites a phone, a child's phone (FamilyFi Me) or an agent and gets a single-use code;
 * for a TV (FamilyFi Me on a TV) it enters the code the TV shows, and FamilyFi hands the TV its code.
 * With `?claim=true`, a signed-in paired app invites its Watch, or its own `rulesOnly` sign-in, and claims it at once;
 * FamilyFi Me on a person's phone does the same for its own Watch (`me-watch`).
 */
export async function POST(request: Request) {
  if (new URL(request.url).searchParams.get("claim") === "true") return claimCompanionRequest(request);
  return withAdmin(request, async (session) => {
    const body = await readJson(request);
    if (!body.ok) return body.response;
    const parsed = Invite.safeParse(body.value);
    if (!parsed.success) {
      if (isCompanionRequest(body.value)) {
        return jsonError(400, "invalid_request", "A Watch (app-watch or me-watch) or an app's Siri and shortcuts (app-controls) is set up by its paired app or phone with ?claim=true.");
      }
      return jsonError(400, "invalid_request", "An app (clientType app) needs its name and route; FamilyFi Me (clientType me) its name, route and the person it is for (personId); a TV (clientType me-tv) its name, the Things group it asks for (groupId), the code it shows (tvCode) and its check number (check); an agent (clientType agent) its name and scope (agent:full, agent:rulesOnly or agent:readOnly).");
    }
    const from = { tunnelled: request.headers.get(TUNNEL_HEADER) === "tunnel", origin: requestOrigin(request) };
    return Response.json(await inviteDevice(session, parsed.data, from), { status: 201 });
  });
}

async function claimCompanionRequest(request: Request) {
  return withMutation(request, async (session) => {
    if (session.device?.clientType === "me") {
      const host = await meWatchHost(session);
      const parsed = await readBody(request, MeWatch, "FamilyFi Me sets up only its Watch: a clientType of me-watch, an identifier and an optional name are required.");
      if (!parsed.ok) return parsed.response;
      return Response.json(await claimMeWatch(host, parsed.data, request.headers.get("user-agent")), { status: 201 });
    }
    const host = companionHost(session);
    const parsed = await readBody(request, Companion, "A clientType of app-watch or app-controls, an identifier and an optional name are required.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await claimCompanion(host, parsed.data, request.headers.get("user-agent")), { status: 201 });
  });
}

/** Whether a body names a Watch or an app's Siri and shortcuts, which only `?claim=true` sets up. */
function isCompanionRequest(value: unknown): boolean {
  const clientType = value && typeof value === "object" ? (value as { clientType?: unknown }).clientType : undefined;
  return clientType === "app-watch" || clientType === "app-controls" || clientType === "me-watch";
}
