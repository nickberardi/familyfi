import { jsonWithETag } from "@/server/http";
import { withSession } from "@/server/guard";
import { listUpstreamChecks } from "@/server/upstream/categories";
import { wordsForRequest } from "@/server/language";

export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, { checks: await listUpstreamChecks(wordsForRequest(request)) }));
}
