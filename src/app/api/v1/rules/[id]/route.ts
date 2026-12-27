import { say } from "@/i18n/message";
import { jsonText, jsonWithETag } from "@/server/http";
import { readBody, withMutation, withSession } from "@/server/guard";
import { deleteRule, updateRule } from "@/server/rule-lifts";
import { getRule, RuleUpdateBody } from "@/server/rules";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    return jsonWithETag(request, { rule: await getRule(id) });
  });
}

export async function PATCH(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, RuleUpdateBody, say("errors.ruleUpdateInvalid"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await updateRule(session, id, parsed.data));
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    return jsonText(request, await deleteRule(id));
  });
}
