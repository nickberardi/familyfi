import { API_VERSION, MIN_API_VERSION_BY_CLIENT } from "@/lib/api-compat";
import type { GatewayHealth } from "@/lib/types";
import { isClientType } from "@/lib/client-type";
import { withSession } from "@/server/guard";
import { readiness, type Readiness } from "@/server/readiness";
import { getUpdateCheckSnapshot } from "@/server/update-check";
import { unifiRequestLoad } from "@/server/unifi/request-meter";

export const dynamic = "force-dynamic";

// Every answer, degraded or not, says which contract it speaks, so a client can tell an update
// from an outage (src/lib/api-compat.ts). A client that names its type with `?clientType=` also gets the
// oldest API version this server serves it; a type this server does not know gets none.
type HealthBody = Readiness["body"] & { gateway?: GatewayHealth };

function healthBody(body: HealthBody, client: string | null) {
  return {
    ...body,
    apiVersion: API_VERSION,
    ...(isClientType(client) ? { minApiVersion: MIN_API_VERSION_BY_CLIENT[client] } : {}),
    update: getUpdateCheckSnapshot(),
  };
}

const NO_STORE = { "cache-control": "no-store" };

function healthResponse({ body, status }: { body: HealthBody; status: number }, client: string | null) {
  return Response.json(healthBody(body, client), { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const client = params.get("clientType");
  if (params.get("gateway") !== "true") return healthResponse(await readiness(), client);
  // How hard FamilyFi works the gateway is the household's own business, so it takes a session and is
  // never part of the public readiness check others poll. It is counted here: the console isn't asked.
  return withSession(request, async () => {
    const ready = await readiness();
    if (ready.status !== 200) return healthResponse(ready, client);
    return healthResponse({ ...ready, body: { ...ready.body, gateway: { requests: unifiRequestLoad() } } }, client);
  });
}
