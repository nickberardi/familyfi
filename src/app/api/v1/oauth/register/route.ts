import { refuseAssistantOutside } from "@/server/assistant-access";
import { register } from "@/server/mcp-remote";

/** OAuth dynamic client registration (RFC 7591), with no record kept: the pairing code grants access. */
export async function POST(request: Request) {
  return (await refuseAssistantOutside(request)) ?? register(request);
}
