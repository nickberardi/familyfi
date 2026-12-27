import { withMutation } from "@/server/guard";
import { checkUpstreamCategory } from "@/server/upstream/categories";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    return jsonText(request, { category: await checkUpstreamCategory(id, wordsForRequest(request)) });
  });
}
