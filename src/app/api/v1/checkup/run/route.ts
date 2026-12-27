import { runCheckupNow } from "@/server/checkup-run";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { wordsForRequest } from "@/server/language";

export async function POST(request: Request) {
  return withMutation(request, async () => jsonText(request, { checkup: await runCheckupNow(wordsForRequest(request)) }));
}
