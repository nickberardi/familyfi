import { childGroupIds, rulesForChild } from "@/server/child-day";
import { isGroupDevice } from "@/lib/client-type";
import { readBody, withMutation, withSession } from "@/server/guard";
import { ApiError } from "@/server/http";
import { createRule, listRules, RuleCreateBody } from "@/server/rules";
import { filterCatalog } from "@/server/filters/catalog";
import { currentLimits } from "@/server/plugins/limits";

export async function GET(request: Request) {
  return withSession(request, async (session) => {
    const url = new URL(request.url);
    const groupId = url.searchParams.get("groupId") ?? undefined;
    if (!isGroupDevice(session.device)) {
      // The rule editor asks for the active filter's catalog beside the rules, and what the setup can enforce.
      if (url.searchParams.get("catalog") === "true") return Response.json({ rules: await listRules(groupId), ...(await filterCatalog()), limits: await currentLimits() });
      return Response.json({ rules: await listRules(groupId) });
    }
    // A child's phone (FamilyFi Me) reads only the rules that cover its own group or a shared Thing.
    const own = session.device.groupId;
    const reads = own ? await childGroupIds(own) : [];
    if (!own || (groupId !== undefined && !reads.includes(groupId))) throw new ApiError(404, "not_found", "Group not found.");
    return Response.json({ rules: await rulesForChild(await listRules(groupId), reads) });
  });
}

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, RuleCreateBody, "Invalid rule.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await createRule(parsed.data), { status: 201 });
  });
}
