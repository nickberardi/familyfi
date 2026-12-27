import { jsonWithETag } from "@/server/http";
import { readsChangeActors } from "@/server/changes";
import { withSession } from "@/server/guard";
import { syncStatus } from "@/server/sync-status";
import { wordsForRequest } from "@/server/language";

export async function GET(request: Request) {
  return withSession(request, async (session) => jsonWithETag(request, await syncStatus({ withActors: readsChangeActors(session) }, wordsForRequest(request))));
}
