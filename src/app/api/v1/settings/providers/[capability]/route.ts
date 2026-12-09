import { readBody, withMutation } from "@/server/guard";
import { ProviderWriteBody, updateProvider } from "@/server/provider-settings";

type Ctx = { params: Promise<{ capability: string }> };

export async function PUT(request: Request, { params }: Ctx) {
  return withMutation(request, async () => {
    const parsed = await readBody(request, ProviderWriteBody, "Provide a provider id, a plugin's code, or its settings.");
    if (!parsed.ok) return parsed.response;
    return Response.json(await updateProvider((await params).capability, parsed.data));
  }, { demoLock: true });
}
