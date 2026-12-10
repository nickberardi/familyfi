import { jsonWithETag } from "@/server/http";
import { withSession } from "@/server/guard";
import { listUpstreamChecks } from "@/server/upstream/categories";

export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, { checks: await listUpstreamChecks() }));
}
