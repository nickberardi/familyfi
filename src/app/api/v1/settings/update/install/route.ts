import { withAdmin } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";
import { installUpdate } from "@/server/updater";

export async function POST(request: Request) {
  return withAdmin(request, async () => jsonText(request, { run: await installUpdate(wordsForRequest(request)) }, { status: 202 }), { demoLock: true, homeAssistant: true });
}
