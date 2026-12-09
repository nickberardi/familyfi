import { z } from "zod";
import { readBody, withMutation } from "@/server/guard";
import { inspectContentFilterPlugin } from "@/server/content-filtering-settings";

const InspectBody = z.object({ source: z.string().min(1).max(500_000) }).strict();

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, InspectBody, "Provide the plugin's code.");
    if (!parsed.ok) return parsed.response;
    return Response.json({ plugin: await inspectContentFilterPlugin(parsed.data.source) });
  }, { demoLock: true });
}
