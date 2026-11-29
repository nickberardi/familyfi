import { token } from "@/server/mcp-remote";

/** OAuth's token endpoint: an authorization code claims the agent's invite; a refresh token renews it. */
export async function POST(request: Request) {
  return token(request);
}
