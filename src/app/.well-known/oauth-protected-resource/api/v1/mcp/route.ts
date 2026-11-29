import { protectedResourceMetadata, publicOrigin } from "@/server/mcp-remote";

/** RFC 9728 metadata for the MCP address: which authorization server signs an assistant in. */
export async function GET(request: Request) {
  return Response.json(protectedResourceMetadata(publicOrigin(request)));
}
