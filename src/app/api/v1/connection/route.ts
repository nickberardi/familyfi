import { jsonWithETag } from "@/server/http";
import { connectionOverview } from "@/server/connection-endpoints";
import { withSession } from "@/server/guard";
import { wordsForRequest } from "@/server/language";

export async function GET(request: Request) {
  return withSession(request, async (session) => jsonWithETag(request, await connectionOverview(session, wordsForRequest(request))));
}
