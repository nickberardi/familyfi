import { getChange, readsChangeActors } from "@/server/changes";
import { withSession } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async (session) => {
    const { id } = await ctx.params;
    return jsonText(request, { change: await getChange(id, { withActor: readsChangeActors(session) }, wordsForRequest(request)) });
  });
}
