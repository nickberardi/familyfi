import { z } from "zod";
import { say } from "@/i18n/message";
import { jsonText, jsonWithETag } from "@/server/http";
import { readBody, withMutation, withSession } from "@/server/guard";
import { FILTER_PLUGINS } from "@/server/plugins/filter/active";
import { getFilterPluginSettings, setFilterPlugin } from "@/server/filter-plugin-settings";

const Body = z.object({ plugin: z.enum(FILTER_PLUGINS) }).strict();

export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, await getFilterPluginSettings()));
}

export async function PUT(request: Request) {
  return withMutation(
    request,
    async () => {
      const parsed = await readBody(request, Body, say("errors.filterServiceFields"));
      if (!parsed.ok) return parsed.response;
      return jsonText(request, await setFilterPlugin(parsed.data.plugin));
    },
    { demoLock: true },
  );
}
