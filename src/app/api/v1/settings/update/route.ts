import { withAdmin } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";
import { viewUpdateSettings } from "@/server/updater";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withAdmin(request, async () => jsonText(request, await viewUpdateSettings(wordsForRequest(request))), { homeAssistant: true });
}
