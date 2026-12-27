import { say } from "@/i18n/message";
import { LeftoverRemovalBody, removeConfirmedLeftovers } from "@/server/checkup-run";
import { readBody, withAdmin } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

export async function POST(request: Request) {
  // Every demo visitor shares one gateway.
  return withAdmin(request, async () => {
    const parsed = await readBody(request, LeftoverRemovalBody, say("errors.checkupPolicyIds"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await removeConfirmedLeftovers(parsed.data.policyIds, wordsForRequest(request)));
  }, { demoLock: true });
}
