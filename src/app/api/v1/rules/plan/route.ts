import { readBody, withMutation } from "@/server/guard";
import { planRule, RulePlanBody } from "@/server/rule-plan";

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, RulePlanBody, "Invalid rule.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await planRule(parsed.data));
  });
}
