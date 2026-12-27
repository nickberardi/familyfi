import { jsonText, jsonWithETag } from "@/server/http";
import { z } from "zod";
import { DEVICE_NAME_MAX, deviceMac, forgetDevice, getDevice, renameDevice } from "@/server/devices";
import { readBody, withMutation, withSession } from "@/server/guard";
import { say } from "@/i18n/message";

const Rename = z.object({ name: z.string().max(DEVICE_NAME_MAX).nullable() }).strict();

type Ctx = { params: Promise<{ mac: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return withSession(request, async () => {
    const { mac } = await ctx.params;
    return jsonWithETag(request, { device: await getDevice(deviceMac(mac)) });
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const { mac } = await ctx.params;
    const { change } = await forgetDevice(deviceMac(mac));
    return jsonText(request, { ok: true, change });
  });
}

export async function PATCH(request: Request, ctx: Ctx) {
  return withMutation(request, async () => {
    const mac = deviceMac((await ctx.params).mac);
    const parsed = await readBody(request, Rename, say("errors.deviceNameFields", { count: DEVICE_NAME_MAX }));
    if (!parsed.ok) return parsed.response;
    return Response.json(await renameDevice(mac, parsed.data.name));
  });
}
