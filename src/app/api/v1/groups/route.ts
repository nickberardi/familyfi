import { z } from "zod";
import { say } from "@/i18n/message";
import { isGroupDevice } from "@/lib/client-type";
import { askingDevice, childGroupIds, groupForChild } from "@/server/child-day";
import { withCardStatus, wantsCardStatus } from "@/server/group-card-status";
import { createGroup, listGroups } from "@/server/groups";
import { readBody, withMutation, withSession } from "@/server/guard";
import { jsonError, jsonText, jsonWithETag } from "@/server/http";
import { wordsForRequest } from "@/server/language";

const Create = z.object({
  kind: z.enum(["family", "things"]),
  name: z.string().min(1),
  monogram: z.string().max(4).optional(),
  familyRole: z.enum(["child", "teen", "adult"]).optional(),
});

export async function GET(request: Request) {
  return withSession(request, async (session) => {
    if (!isGroupDevice(session.device)) {
      const groups = await listGroups();
      return jsonWithETag(request, { groups: wantsCardStatus(request) ? await withCardStatus(groups, wordsForRequest(request)) : groups });
    }
    // A child's phone (FamilyFi Me) reads its own group first, then the Things shared with children.
    const own = session.device.groupId;
    const reads = own ? await childGroupIds(own) : [];
    const device = own ? await askingDevice(session.device!.id, own) : null;
    const groups = await listGroups();
    const read = reads.flatMap((id) => groups.filter((group) => group.id === id));
    return jsonWithETag(request, { groups: await Promise.all(read.map((group) => groupForChild(group, own!, device))) });
  });
}

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, Create, say("errors.groupFields"));
    if (!parsed.ok) return parsed.response;
    if (parsed.data.kind === "family" && !parsed.data.familyRole) {
      return jsonError(request, 400, "invalid_request", say("errors.groupNeedsRole"));
    }
    return jsonText(request, await createGroup(parsed.data), { status: 201 });
  });
}
