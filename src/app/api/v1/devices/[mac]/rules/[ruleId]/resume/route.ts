import { liftDeviceRule, readDeviceLiftBody } from "@/server/device-lifts";
import { deviceMac } from "@/server/devices";
import { withMutation } from "@/server/guard";

type Ctx = { params: Promise<{ mac: string; ruleId: string }> };

/** Puts the rule back for the device; on `internet`, ends its own block. */
export async function POST(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const { mac: raw, ruleId } = await ctx.params;
    const mac = deviceMac(raw);
    const read = await readDeviceLiftBody(request, "resume");
    if (!read.ok) return read.response;
    return Response.json(await liftDeviceRule(session, "resume", { mac, ruleId }, read.body));
  });
}
