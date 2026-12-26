import { say } from "@/i18n/message";
import { jsonText, jsonWithETag } from "@/server/http";
import { readBody, withMutation, withSession } from "@/server/guard";
import { wordsForRequest } from "@/server/language";
import { getUnifiSettings, UnifiSettingsBody, updateUnifiSettings } from "@/server/unifi-settings";

export async function GET(request: Request) {
  return withSession(request, async () => jsonWithETag(request, { unifi: await getUnifiSettings(wordsForRequest(request)) }));
}

export async function PUT(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, UnifiSettingsBody, say("errors.unifiFields"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await updateUnifiSettings(parsed.data, wordsForRequest(request)));
  }, { demoLock: true });
}
