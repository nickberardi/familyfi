import { z } from "zod";
import { say } from "@/i18n/message";
import { assignDevice, deviceMac } from "@/server/devices";
import { isAdministrator } from "@/server/connection";
import { readBody, withMutation } from "@/server/guard";
import { jsonError, jsonText } from "@/server/http";

const Body = z.object({
  groupId: z.string().nullable(),
  /** Moves a device out of the group of the person whose paired app it runs. */
  override: z.boolean().optional(),
});

type Ctx = { params: Promise<{ mac: string }> };

export async function PUT(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const parsed = await readBody(request, Body, say("errors.deviceGroupFields"));
    if (!parsed.ok) return parsed.response;
    // Only an administrator overrides a person's lock; agents and Home Assistant assign as before.
    if (parsed.data.override && !isAdministrator(session)) return jsonError(request, 403, "administrator_required", say("errors.deviceLockedToPerson"));
    return jsonText(request, await assignDevice(mac, parsed.data.groupId, { override: parsed.data.override }));
  });
}
