import { jsonCaughtError } from "@/server/http";
import { serveMcp } from "@/server/mcp-remote";

/** FamilyFi's MCP address: MCP's streamable HTTP, one JSON answer per message, for a signed-in agent. */
export async function POST(request: Request) {
  try {
    return await serveMcp(request);
  } catch (error) {
    return jsonCaughtError(request, error);
  }
}

/** No server-sent stream: FamilyFi never sends a message nobody asked for (MCP streamable HTTP allows 405). */
export async function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
