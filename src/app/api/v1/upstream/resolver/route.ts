import { say } from "@/i18n/message";
import { jsonWithETag, jsonText } from "@/server/http";
import { readBody, withMutation, withSession } from "@/server/guard";
import { clearHouseholdResolver, getHouseholdResolver, HouseholdResolverBody, setHouseholdResolver } from "@/server/upstream/household-resolver";
import { wordsForRequest } from "@/server/language";

export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, { resolver: await getHouseholdResolver(wordsForRequest(request)) }));
}

export async function PUT(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, HouseholdResolverBody, say("errors.resolverFields"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, { resolver: await setHouseholdResolver(parsed.data, wordsForRequest(request)) });
  }, { demoLock: true });
}

export async function DELETE(request: Request) {
  return withMutation(request, async () => {
    await clearHouseholdResolver();
    return Response.json({ ok: true });
  }, { demoLock: true });
}
