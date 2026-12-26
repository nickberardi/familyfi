import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { liftGroupRule } from "@/server/group-internet";
import { readLiftBody } from "@/server/rule-lifts";

type Ctx = { params: Promise<{ id: string; ruleId: string }> };

/** Ends a pause. An allowance is ended by `disallow`. For one group alone. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id, ruleId } = await ctx.params;
    const read = await readLiftBody(request, "resume");
    if (!read.ok) return read.response;
    return jsonText(request, await liftGroupRule(session, "resume", { groupId: id, ruleId }, read.body));
  });
}
