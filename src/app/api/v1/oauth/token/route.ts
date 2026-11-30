import { refuseAssistantOutside } from "@/server/assistant-access";
import { token } from "@/server/mcp-remote";

/** OAuth's token endpoint: an authorization code claims the agent's invite; a refresh token renews it. */
export async function POST(request: Request) {
  return (await refuseAssistantOutside(request)) ?? token(request);
}
