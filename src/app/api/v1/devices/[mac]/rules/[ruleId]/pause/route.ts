import { liftDeviceRule, readDeviceLiftBody } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";

type Ctx = { params: Promise<{ mac: string; ruleId: string }> };

/** Lifts the rule for the device alone until `until`, which is required; on `internet`, blocks all its internet. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { mac: raw, ruleId } = await ctx.params;
    const mac = deviceMac(raw);
    const read = await readDeviceLiftBody(request, "pause");
    if (!read.ok) return read.response;
    return Response.json(await liftDeviceRule(session, "pause", { mac, ruleId }, read.body));
  });
}
