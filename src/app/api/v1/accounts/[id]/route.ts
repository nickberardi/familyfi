import { say } from "@/i18n/message";
import { jsonText, jsonWithETag } from "@/server/http";
import { z } from "zod";
import { deleteAccount, getAccount, updateAccount } from "@/server/accounts";
import { readBody, withMutation, withSession } from "@/server/guard";

const Update = z.object({
  displayName: z.string().min(1).optional(),
  groupId: z.string().min(1).optional(),
  isAdmin: z.boolean().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    return jsonWithETag(request, { account: await getAccount(id) });
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, Update, say("errors.accountUpdateInvalid"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await updateAccount(id, parsed.data));
  }, { demoLock: true });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const { change } = await deleteAccount(id);
    return jsonText(request, { ok: true, change });
  }, { demoLock: true });
}
