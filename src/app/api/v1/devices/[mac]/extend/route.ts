import { extendDevice } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { ExtendTargetBody, readVerbBody } from "@/server/lift-bodies";

type Ctx = { params: Promise<{ mac: string }> };

/** Adds `minutes` to the device's own block, its unblock, or its lift of one rule. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const read = await readVerbBody(request, ExtendTargetBody);
    if (!read.ok) return read.response;
    return jsonText(request, await extendDevice(session, mac, read.body));
  });
}
