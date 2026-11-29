import { authorizePage, authorizeSubmit } from "@/server/mcp-remote";

/** The page where the person pastes a pairing code from Connect an agent, to sign an assistant in. */
export async function GET(request: Request) {
  return authorizePage(request);
}

/** The pasted code: back to the assistant with an authorization code, or the page again with why not. */
export async function POST(request: Request) {
  return authorizeSubmit(request);
}
