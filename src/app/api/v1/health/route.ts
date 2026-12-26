import type { GatewayHealth } from "@/lib/types";
import { API_VERSION, MIN_API_VERSION_BY_CLIENT, MIN_APP_API_VERSION, MIN_WATCH_API_VERSION } from "@/lib/api-compat";
import { isClientType } from "@/lib/client-type";
import { gatewayHealth } from "@/server/gateway-health";
import { withSession } from "@/server/guard";
import { readiness, type Readiness } from "@/server/readiness";
import { getUpdateCheckSnapshot } from "@/server/update-check";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

export const dynamic = "force-dynamic";

// Every answer, degraded or not, says which contract it speaks, so a client can tell an update
// from an outage (src/lib/api-compat.ts). A client that names its type with `?clientType=` also gets the
// oldest API version this server serves it; a type this server does not know gets none.
function healthBody(body: Readiness["body"] & { gateway?: GatewayHealth }, client: string | null) {
  return {
    ...body,
    apiVersion: API_VERSION,
    minAppApiVersion: MIN_APP_API_VERSION,
    minWatchApiVersion: MIN_WATCH_API_VERSION,
    ...(isClientType(client) ? { minApiVersion: MIN_API_VERSION_BY_CLIENT[client] } : {}),
    update: getUpdateCheckSnapshot(),
  };
}

const NO_STORE = { "cache-control": "no-store" };

function healthResponse({ body, status }: Readiness, client: string | null) {
  return Response.json(healthBody(body, client), { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const client = params.get("clientType");
  if (params.get("gateway") !== "true") return healthResponse(await readiness(), client);
  // The gateway's readings name the household's UniFi devices and cost the console a request per
  // device, so they take a session and are never part of the public readiness check others poll.
  return withSession(request, async () => {
    const ready = await readiness();
    if (ready.status !== 200) return healthResponse(ready, client);
    const gateway = await gatewayHealth(wordsForRequest(request));
    return jsonText(request, healthBody({ ...ready.body, gateway }, client), { headers: NO_STORE });
  });
}
