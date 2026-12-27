import { jsonWithETag } from "@/server/http";
import { connectionOverview } from "@/server/connection-endpoints";
import { withSession } from "@/server/guard";

export async function GET(request: Request) {
  return withSession(request, async (session) => jsonWithETag(request, await connectionOverview(session)));
}
