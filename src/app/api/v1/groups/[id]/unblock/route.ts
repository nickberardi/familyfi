import { unblockGroup } from "@/server/group-lifts";
import { withMutation } from "@/server/guard";
import { UnblockBody, readVerbBody } from "@/server/lift-bodies";
import { jsonText } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Unblocks the group: its block ends, and each rule blocking it now is lifted for it alone until that rule's windows end, or every rule until `until`. With `ruleId`, only that rule is lifted. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, UnblockBody);
    if (!read.ok) return read.response;
    return jsonText(request, await unblockGroup(session, id, read.body));
  });
}
