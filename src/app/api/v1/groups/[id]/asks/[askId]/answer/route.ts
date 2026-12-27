import { answerAsk } from "@/server/ask-answers";
import { withAdmin } from "@/server/guard";
import { jsonText } from "@/server/http";
import { AnswerBody, readVerbBody } from "@/server/lift-bodies";

type Ctx = { params: Promise<{ id: string; askId: string }> };

/** A parent's answer to a child's waiting ask, from a browser, their app or its Watch, or Home Assistant acting for them. */
export async function POST(request: Request, ctx: Ctx) {
  return withAdmin(request, async (session) => {
    const { id, askId } = await ctx.params;
    const read = await readVerbBody(request, AnswerBody);
    if (!read.ok) return read.response;
    return jsonText(request, await answerAsk(session, id, askId, read.body));
  }, { homeAssistant: true, watch: true });
}
