import { z } from "zod";
import { say } from "@/i18n/message";
import { dismissFinding } from "@/server/checkup";
import { readBody, withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({ dismissed: z.boolean() });

export async function PATCH(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const id = decodeURIComponent((await ctx.params).id);
    const parsed = await readBody(request, Body, say("errors.checkupDismissed"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, { checkup: await dismissFinding(id, parsed.data.dismissed, wordsForRequest(request)) });
  });
}
