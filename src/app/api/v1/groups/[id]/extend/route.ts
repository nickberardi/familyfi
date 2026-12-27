import { extendGroup } from "@/server/group-lifts";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { ExtendTargetBody, readVerbBody } from "@/server/lift-bodies";

type Ctx = { params: Promise<{ id: string }> };

/** Adds `minutes` to the group's block, its unblock, or its lift of one rule. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, ExtendTargetBody);
    if (!read.ok) return read.response;
    return jsonText(request, await extendGroup(session, id, read.body));
  });
}
