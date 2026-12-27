import { jsonWithETag } from "@/server/http";
import { checkupState } from "@/server/checkup";
import { withSession } from "@/server/guard";
import { wordsForRequest } from "@/server/language";

/** What the network checkup last found, and which checks passed. */
export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, { checkup: await checkupState(wordsForRequest(request)) }));
}
