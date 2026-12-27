import { blockDevice } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { UntilBody, readVerbBody } from "@/server/lift-bodies";

type Ctx = { params: Promise<{ mac: string }> };

/** Blocks all the device's internet until `until`, which is required. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const read = await readVerbBody(request, UntilBody);
    if (!read.ok) return read.response;
    return jsonText(request, await blockDevice(session, mac, read.body));
  });
}
