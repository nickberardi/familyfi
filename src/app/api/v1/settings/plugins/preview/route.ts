import { z } from "zod";
import { readBody, withMutation } from "@/server/guard";
import { FILTER_PLUGINS } from "@/server/plugins/filter/active";
import { previewFilterPlugin } from "@/server/rule-plan";

const Body = z.object({ plugin: z.enum(FILTER_PLUGINS) }).strict();

/** What switching to a plugin would do to each saved filter rule. Writes nothing. */
export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, Body, "plugin must be unifi or cybersecure.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await previewFilterPlugin(parsed.data.plugin));
  });
}
