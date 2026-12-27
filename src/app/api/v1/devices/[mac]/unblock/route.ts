import { unblockDevice } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";
import { jsonText } from "@/server/http";
import { DeviceUnblockBody, readVerbBody } from "@/server/lift-bodies";

type Ctx = { params: Promise<{ mac: string }> };

/** Unblocks the device alone: its own block ends, and what blocks it with its group leaves it out until that ends, or every rule until `until`. With `ruleId`, only that rule is lifted. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const read = await readVerbBody(request, DeviceUnblockBody);
    if (!read.ok) return read.response;
    return jsonText(request, await unblockDevice(session, mac, read.body));
  });
}
