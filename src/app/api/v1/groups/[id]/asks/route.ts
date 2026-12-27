import { say } from "@/i18n/message";
import { AskBody, fileAsk, requireChild } from "@/server/asks";
import { readBody, withMutation } from "@/server/guard";

type Ctx = { params: Promise<{ id: string }> };

/** A child's ask for more time, from FamilyFi Me on its own group: to be unblocked, or minutes in a rule's window. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    requireChild(session);
    const read = await readBody(request, AskBody, say("errors.askFields"));
    if (!read.ok) return read.response;
    return Response.json(await fileAsk(session, id, read.data));
  });
}
