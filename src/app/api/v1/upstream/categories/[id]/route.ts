import { say } from "@/i18n/message";
import { jsonWithETag, jsonText } from "@/server/http";
import { readBody, withMutation, withSession } from "@/server/guard";
import { deleteUpstreamCategory, getUpstreamCategory, updateUpstreamCategory, UpstreamCategoryUpdateBody } from "@/server/upstream/categories";
import { wordsForRequest } from "@/server/language";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    return jsonWithETag(request, { category: await getUpstreamCategory(id, wordsForRequest(request)) });
  });
}

export async function PATCH(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, UpstreamCategoryUpdateBody, say("errors.categoryUpdateInvalid"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await updateUpstreamCategory(id, parsed.data, wordsForRequest(request)));
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    await deleteUpstreamCategory(id);
    return Response.json({ ok: true });
  });
}
