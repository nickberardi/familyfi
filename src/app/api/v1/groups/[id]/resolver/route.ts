import { say } from "@/i18n/message";
import { jsonWithETag } from "@/server/http";
import { z } from "zod";
import { readBody, withMutation, withSession } from "@/server/guard";
import { clearGroupResolver, getGroupResolver, setGroupResolver } from "@/server/upstream/group-resolver";
import { wordsForRequest } from "@/server/language";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({ url: z.string().min(1) });

export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async () => {
    const { id } = await ctx.params;
    return jsonWithETag(request, { resolver: await getGroupResolver(id, wordsForRequest(request)) });
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    const parsed = await readBody(request, Body, say("errors.resolverUrlMissing"));
    if (!parsed.ok) return parsed.response;
    return Response.json({ group: await setGroupResolver(id, parsed.data.url) });
  }, { demoLock: true });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { id } = await ctx.params;
    return Response.json({ group: await clearGroupResolver(id) });
  }, { demoLock: true });
}
