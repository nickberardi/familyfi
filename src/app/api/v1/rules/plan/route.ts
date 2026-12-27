import { say } from "@/i18n/message";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";
import { readBody, withMutation } from "@/server/guard";
import { planRule, RulePlanBody } from "@/server/rule-plan";

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, RulePlanBody, say("errors.ruleInvalid"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await planRule(parsed.data, wordsForRequest(request)));
  });
}
