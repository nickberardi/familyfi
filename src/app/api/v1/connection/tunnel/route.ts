import { say } from "@/i18n/message";
import { readBody, withAdmin } from "@/server/guard";
import { changeRemoteAccess, RemoteAccessBody, remoteAccessState } from "@/server/tunnel/remote-access";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

export async function GET(request: Request) {
  return withAdmin(request, async () => jsonText(request, { tunnel: await remoteAccessState(wordsForRequest(request)) }));
}

export async function PUT(request: Request) {
  return withAdmin(request, async () => {
    const parsed = await readBody(request, RemoteAccessBody, say("errors.tunnelFields"));
    if (!parsed.ok) return parsed.response;
    return jsonText(request, { tunnel: await changeRemoteAccess(parsed.data, wordsForRequest(request)) });
  }, { demoLock: true });
}
