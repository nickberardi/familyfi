import { mcpBundle } from "@/server/mcp-bundle";

/** The FamilyFi extension for Claude Desktop: the MCP server in an MCP Bundle. Public, like the server. */
export async function GET() {
  return new Response(new Uint8Array(await mcpBundle()), {
    headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="FamilyFi.mcpb"', "cache-control": "no-store" }, // not shown: headers
  });
}
