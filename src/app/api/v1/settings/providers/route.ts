import { withSession } from "@/server/guard";
import { getProviders } from "@/server/provider-settings";

export async function GET(request: Request) {
  return withSession(request, async () => Response.json(await getProviders()));
}
