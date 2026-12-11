import { readBody, withMutation } from "@/server/guard";
import { UpdateProfileBody, deleteProfile, updateProfile } from "@/server/screen-time-profiles";

type Ctx = { params: Promise<{ id: string; profileId: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id, profileId } = await ctx.params;
    const parsed = await readBody(request, UpdateProfileBody, "Invalid profile update.");
    if (!parsed.ok) return parsed.response;
    await updateProfile(id, profileId, parsed.data);
    return new Response(null, { status: 204 });
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id, profileId } = await ctx.params;
    await deleteProfile(id, profileId);
    return new Response(null, { status: 204 });
  });
}
