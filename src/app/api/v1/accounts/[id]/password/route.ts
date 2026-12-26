import { z } from "zod";
import { say } from "@/i18n/message";
import { setAccountPassword } from "@/server/accounts";
import { readBody, withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";

const Body = z.object({
  password: z.string().min(8),
});

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, Body, say("errors.passwordTooShort"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await setAccountPassword(id, parsed.data.password));
  }, { demoLock: true });
}
