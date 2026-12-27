import { withMutation } from "@/server/guard";
import { ExtendBody, readVerbBody } from "@/server/lift-bodies";
import { extendRule } from "@/server/rule-lifts";
import { jsonText } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Adds `minutes` to the rule's timed pause. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, ExtendBody);
    if (!read.ok) return read.response;
    return jsonText(request, await extendRule(id, read.body.minutes));
  });
}
