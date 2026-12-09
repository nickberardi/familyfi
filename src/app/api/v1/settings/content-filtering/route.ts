import { readBody, withMutation, withSession } from "@/server/guard";
import { ContentFilteringBody, getContentFiltering, updateContentFiltering } from "@/server/content-filtering-settings";

export async function GET(request: Request) {
  return withSession(request, async () => Response.json({ contentFiltering: await getContentFiltering() }));
}

export async function PUT(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, ContentFilteringBody, "Provide a plugin id, a plugin's code, or its settings.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await updateContentFiltering(parsed.data));
  }, { demoLock: true });
}
