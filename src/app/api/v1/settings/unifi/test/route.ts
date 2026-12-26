import { say } from "@/i18n/message";
import { readBody, withMutation } from "@/server/guard";
import { tryUnifiConnection, UnifiTestBody } from "@/server/unifi-settings";

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, UnifiTestBody, say("errors.unifiTestFields"));
    if (!parsed.ok) return parsed.response;
    return Response.json({ ok: true, ...(await tryUnifiConnection(parsed.data)) });
  });
}
