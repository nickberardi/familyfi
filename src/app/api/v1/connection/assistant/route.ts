import { z } from "zod";
import { AssistantMode } from "@prisma/client";
import { getAssistantAccess, setAssistantAccess } from "@/server/assistant-access";
import { readBody, withAdmin } from "@/server/guard";
import { forgetRouteReached } from "@/server/tunnel/remote-access";

const Body = z
  .object({
    mode: z.enum(AssistantMode),
    url: z.string().max(2048).optional(),
    teamDomain: z.string().max(253).optional(),
    aud: z.string().max(128).optional(),
  })
  .strict();

/**
 * Remote access for AI assistants (Pair Agent): how an assistant in its maker's cloud reaches the MCP
 * address, apart from the route Remote access publishes to devices. See src/server/assistant-access.ts.
 */
export async function GET(request: Request) {
  return withAdmin(request, async () => Response.json({ assistant: await getAssistantAccess() }));
}

export async function PUT(request: Request) {
  return withAdmin(
    request,
    async () => {
      const parsed = await readBody(request, Body, "Send a mode, and the address (and for Cloudflare Access its team domain and AUD tag) it needs.");
      if (!parsed.ok) return parsed.response;
      const assistant = await setAssistantAccess(parsed.data);
      // The remote-access port answers the new address at once.
      forgetRouteReached();
      return Response.json({ assistant });
    },
    { demoLock: true },
  );
}
