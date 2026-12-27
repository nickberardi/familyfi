import { say } from "@/i18n/message";
import { jsonWithETag, jsonText } from "@/server/http";
import { readBody, withMutation, withSession } from "@/server/guard";
import { createUpstreamCategory, listUpstreamCategories, UpstreamCategoryCreateBody } from "@/server/upstream/categories";
import { wordsForRequest } from "@/server/language";

export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, { categories: await listUpstreamCategories(wordsForRequest(request)) }));
}

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, UpstreamCategoryCreateBody, say("errors.categoryInvalid"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, { category: await createUpstreamCategory(parsed.data, wordsForRequest(request)) }, { status: 201 });
  });
}
