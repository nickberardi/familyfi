import { mcpServerSource } from "@/server/mcp-bundle";

/**
 * FamilyFi's MCP server, for an AI app that runs MCP servers on a computer at home. It holds no
 * secrets, so it needs no session, and the phone gateway passes only `/api/v1/*`, so it is never
 * served over remote access.
 */
export async function GET() {
  return new Response(new Uint8Array(await mcpServerSource()), {
    headers: { "content-type": "text/javascript; charset=utf-8", "content-disposition": 'attachment; filename="familyfi-mcp.mjs"', "cache-control": "no-store" }, // not shown: headers
  });
}
