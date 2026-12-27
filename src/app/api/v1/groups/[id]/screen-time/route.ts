import { say } from "@/i18n/message";
import { isGroupDevice } from "@/lib/client-type";
import { withSession } from "@/server/guard";
import { ApiError, jsonWithETag } from "@/server/http";
import { readScreenTime } from "@/server/screen-time-profiles";

type Ctx = { params: Promise<{ id: string }> };

/** A child's Screen Time profiles and always-allowed apps. `?include=selection` adds Apple's picks. */
export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async (session) => {
    const { id } = await ctx.params;
    if (isGroupDevice(session.device)) {
      // A child's phone (FamilyFi Me) reads its own group's alone; any other is not there for it.
      const own = session.device.groupId;
      if (!own || own !== id) throw new ApiError(404, "not_found", say("errors.groupNotFound"));
    }
    const withSelection = new URL(request.url).searchParams.get("include") === "selection";
    return jsonWithETag(request, await readScreenTime(id, withSelection));
  });
}
