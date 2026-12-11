import { readBody, withMutation } from "@/server/guard";
import { CreateProfileBody, createProfile } from "@/server/screen-time-profiles";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, CreateProfileBody, "Give the profile a name and say what it does.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await createProfile(id, parsed.data), { status: 201 });
  });
}
