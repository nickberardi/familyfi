import { blockGroup } from "@/server/group-lifts";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { OpenUntilBody, readVerbBody } from "@/server/lift-bodies";

type Ctx = { params: Promise<{ id: string }> };

/** Blocks all the group's internet, until `until` or until resumed. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, OpenUntilBody);
    if (!read.ok) return read.response;
    return jsonText(request, await blockGroup(session, id, read.body));
  });
}
