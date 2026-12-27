import { withMutation } from "@/server/guard";
import { OpenUntilBody, readVerbBody } from "@/server/lift-bodies";
import { pauseRule } from "@/server/rule-lifts";
import { jsonText } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Pauses the rule for everyone it covers, until `until` or until resumed. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, OpenUntilBody);
    if (!read.ok) return read.response;
    return jsonText(request, await pauseRule(session, id, read.body));
  });
}
