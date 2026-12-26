import { enqueueChange } from "@/server/changes";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";

export async function POST(request: Request) {
  return withMutation(request, async () => {
    const change = await enqueueChange("retry");
    return jsonText(request, { change });
  });
}
