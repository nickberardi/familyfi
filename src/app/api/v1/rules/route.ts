import { askingDevice, childGroupIds, rulesForChild } from "@/server/child-day";
import { say } from "@/i18n/message";
import { isGroupDevice } from "@/lib/client-type";
import { readBody, withMutation, withSession } from "@/server/guard";
import { ApiError, jsonText, jsonWithETag } from "@/server/http";
import { createRule, listRules, RuleCreateBody } from "@/server/rules";

export async function GET(request: Request) {
  return withSession(request, async (session) => {
    const groupId = new URL(request.url).searchParams.get("groupId") ?? undefined;
    if (!isGroupDevice(session.device)) return jsonWithETag(request, { rules: await listRules(groupId) });
    // A child's phone (FamilyFi Me) reads only the rules that cover its own group or a shared Thing.
    const own = session.device.groupId;
    const reads = own ? await childGroupIds(own) : [];
    if (!own || (groupId !== undefined && !reads.includes(groupId))) throw new ApiError(404, "not_found", say("errors.groupNotFound"));
    return jsonWithETag(request, { rules: await rulesForChild(await listRules(groupId), reads, own, await askingDevice(session.device!.id, own)) });
  });
}

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, RuleCreateBody, say("errors.ruleInvalid"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await createRule(parsed.data), { status: 201 });
  });
}
