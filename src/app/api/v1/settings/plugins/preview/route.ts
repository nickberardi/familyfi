import { z } from "zod";
import { say } from "@/i18n/message";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";
import { readBody, withMutation } from "@/server/guard";
import { FILTER_PLUGINS } from "@/server/plugins/filter/active";
import { previewFilterPlugin } from "@/server/rule-plan";

const Body = z.object({ plugin: z.enum(FILTER_PLUGINS) }).strict();

/** What switching to a plugin would do to each saved filter rule. Writes nothing. */
export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, Body, say("errors.filterServiceFields"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await previewFilterPlugin(parsed.data.plugin, wordsForRequest(request)));
  });
}
