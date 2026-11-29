import { authorizationServerMetadata, publicOrigin } from "@/server/mcp-remote";

/** RFC 8414 metadata for the issuer at `/api/v1/oauth`. */
export async function GET(request: Request) {
  return Response.json(authorizationServerMetadata(publicOrigin(request)));
}
