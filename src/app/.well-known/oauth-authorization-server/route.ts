import { authorizationServerMetadata, publicOrigin } from "@/server/mcp-remote";

/** The same metadata at the root, for an MCP client that looks for it there (MCP 2025-03-26). */
export async function GET(request: Request) {
  return Response.json(authorizationServerMetadata(publicOrigin(request)));
}
