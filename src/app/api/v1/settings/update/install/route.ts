import { withAdmin } from "@/server/guard";
import { jsonText } from "@/server/http";
import { installUpdate } from "@/server/updater";

export async function POST(request: Request) {
  return withAdmin(request, async () => jsonText(request, { run: await installUpdate() }, { status: 202 }), { demoLock: true, homeAssistant: true });
}
