import { say } from "@/i18n/message";
import { readBody, withAdmin } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";
import { setUpdateSchedule, UpdateScheduleBody } from "@/server/updater";

export async function PUT(request: Request) {
  return withAdmin(request, async () => {
    const parsed = await readBody(request, UpdateScheduleBody, say("errors.updateScheduleFields"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, await setUpdateSchedule(parsed.data, wordsForRequest(request)));
  }, { demoLock: true });
}
