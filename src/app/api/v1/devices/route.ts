import { jsonWithETag } from "@/server/http";
import { TUNNEL_HEADER } from "@/lib/constants";
import { requestOrigin } from "@/server/auth";
import { listDevices } from "@/server/devices";
import { withSession } from "@/server/guard";

export async function GET(request: Request) {
  return withSession(request, async (session) => {
    // The address an administrator's browser opened FamilyFi at, which can tell FamilyFi the
    // computer it runs on. A paired device's request sets its own Host, so it never does.
    const address = !session.device && request.headers.get(TUNNEL_HEADER) !== "tunnel" ? requestOrigin(request) : null;
    return jsonWithETag(request, { devices: await listDevices(new URL(request.url).searchParams.get("assignment"), address) });
  });
}
