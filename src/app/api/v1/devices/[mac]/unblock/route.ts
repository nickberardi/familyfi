import { readDeviceLiftBody, unblockDevice } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";

type Ctx = { params: Promise<{ mac: string }> };

/** Unblocks the device alone: its own block ends, and what blocks it with its group leaves it out until that ends, or every rule until `until`. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const read = await readDeviceLiftBody(request, "unblock");
    if (!read.ok) return read.response;
    return Response.json(await unblockDevice(session, "unblock", mac, read.body));
  });
}
