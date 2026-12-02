import { z } from "zod";
import { assignDevice, deviceMac } from "@/server/devices";
import { isAdministrator } from "@/server/connection";
import { readBody, withMutation } from "@/server/guard";
import { jsonError } from "@/server/http";

const Body = z.object({
  groupId: z.string().nullable(),
  /** Moves a device out of the group of the person whose paired app it runs. */
  override: z.boolean().optional(),
});

type Ctx = { params: Promise<{ mac: string }> };

export async function PUT(request: Request, ctx: Ctx) {
  return withMutation(request, async (session) => {
    const mac = deviceMac((await ctx.params).mac);
    const parsed = await readBody(request, Body, "groupId is required (null for quarantine).");
    if (!parsed.ok) return parsed.response;
    // Only an administrator overrides a person's lock; agents and Home Assistant assign as before.
    if (parsed.data.override && !isAdministrator(session)) return jsonError(403, "administrator_required", "Only an administrator moves a device out of its person's group.");
    return Response.json(await assignDevice(mac, parsed.data.groupId, { override: parsed.data.override }));
  });
}
