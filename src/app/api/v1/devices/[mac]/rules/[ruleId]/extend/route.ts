import { liftDeviceRule, readDeviceLiftBody } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";

type Ctx = { params: Promise<{ mac: string; ruleId: string }> };

/** Adds `minutes` to the device's timed lift of the rule; on `internet`, to its own block. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { mac: raw, ruleId } = await ctx.params;
    const mac = deviceMac(raw);
    const read = await readDeviceLiftBody(request, "extend");
    if (!read.ok) return read.response;
    return Response.json(await liftDeviceRule(session, "extend", { mac, ruleId }, read.body));
  });
}
