import { withMutation } from "@/server/guard";
import { EmptyBody, readVerbBody } from "@/server/lift-bodies";
import { resumeRule } from "@/server/rule-lifts";

type Ctx = { params: Promise<{ id: string }> };

/** Ends the rule's pause for everyone it covers. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const read = await readVerbBody(request, EmptyBody);
    if (!read.ok) return read.response;
    return Response.json(await resumeRule(id));
  });
}
