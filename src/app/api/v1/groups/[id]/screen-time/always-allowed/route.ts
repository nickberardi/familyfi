import { say } from "@/i18n/message";
import { readBody, withMutation } from "@/server/guard";
import { AlwaysAllowedBody, clearAlwaysAllowed, setAlwaysAllowed } from "@/server/screen-time-profiles";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, AlwaysAllowedBody, say("errors.screenTimePickCounts"));
    if (!parsed.ok) return parsed.response;
    await setAlwaysAllowed(id, parsed.data);
    return new Response(null, { status: 204 });
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    await clearAlwaysAllowed(id);
    return new Response(null, { status: 204 });
  });
}
