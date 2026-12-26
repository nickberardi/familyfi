import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { readUnblockBody, unblockGroup } from "@/server/group-unblock";

type Ctx = { params: Promise<{ id: string }> };

/** Adds `minutes` to the group's timed unblock. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const read = await readUnblockBody(request, "extend");
    if (!read.ok) return read.response;
    return jsonText(request, await unblockGroup(session, "extend", id, read.body));
  });
}
