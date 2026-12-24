import { readDeviceLiftBody, unblockDevice } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";

type Ctx = { params: Promise<{ mac: string }> };

/** Ends the device's unblock: it follows its group again. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const read = await readDeviceLiftBody(request, "end");
    if (!read.ok) return read.response;
    return Response.json(await unblockDevice(session, "end", mac, read.body));
  });
}
