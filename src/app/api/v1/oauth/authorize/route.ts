import { refuseAssistantOutside } from "@/server/assistant-access";
import { authorizePage, authorizeSubmit } from "@/server/mcp-remote";

/** The page where the person pastes a pairing code from Connect an agent, to sign an assistant in. */
export async function GET(request: Request) {
  return (await refuseAssistantOutside(request)) ?? authorizePage(request);
}

/** The pasted code: back to the assistant with an authorization code, or the page again with why not. */
export async function POST(request: Request) {
  return (await refuseAssistantOutside(request)) ?? authorizeSubmit(request);
}
