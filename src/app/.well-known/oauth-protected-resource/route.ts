import { protectedResourceMetadata, publicOrigin } from "@/server/mcp-remote";

/** The MCP address's metadata at the root too, for an MCP client that looks for it there. */
export async function GET(request: Request) {
  return Response.json(protectedResourceMetadata(publicOrigin(request)));
}
