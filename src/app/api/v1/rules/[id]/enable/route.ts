import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { EnableBody, readVerbBody } from "@/server/lift-bodies";
import { switchRule } from "@/server/rule-lifts";

type Ctx = { params: Promise<{ id: string }> };

/** Turns the rule on or off. Off leaves its policies in place, disabled, and ends any pause on it; a group's own lift is untouched. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, EnableBody);
    if (!read.ok) return read.response;
    return jsonText(request, await switchRule(session, id, read.body.enabled));
  });
}
