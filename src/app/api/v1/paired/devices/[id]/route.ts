import { z } from "zod";
import { say } from "@/i18n/message";
import { AGENT_SCOPE_VALUES } from "@/lib/client-type";
import { ME_PROTECTION, parseMeRoutineReport, type MeRoutineReport } from "@/lib/me-protection";
import { isAdministrator } from "@/server/connection";
import { readBody, withMutation, withSession } from "@/server/guard";
import { jsonError } from "@/server/http";
import { getPairedDevice, revokePairedDevice, setMeProtection, setMeRoutineReport, updatePairedDevice } from "@/server/paired-devices";

type Ctx = { params: Promise<{ id: string }> };

const Update = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    scope: z.enum(AGENT_SCOPE_VALUES).optional(),
    protection: z.enum(ME_PROTECTION).optional(),
    // null: the phone no longer follows this house's routine (it has another main house).
    routine: z
      .unknown()
      .refine((value) => value === undefined || value === null || parseMeRoutineReport(value) !== null, "Send a routine report: appliedAt, refused, unmatched, authorization and notices, or null.") // not shown: readBody answers with its own
      .transform((value) => (value === undefined || value === null ? value : (parseMeRoutineReport(value) as MeRoutineReport)))
      .optional(),
    networkMac: z.string().trim().min(1).nullable().optional(),
    notThisMac: z.string().trim().min(1).optional(),
  })
  .refine(
    (body) => body.displayName !== undefined || body.scope !== undefined || body.protection !== undefined || body.routine !== undefined || body.networkMac !== undefined || body.notThisMac !== undefined,
    "Nothing to change.", // not shown: readBody answers with its own
  )
  .refine((body) => body.networkMac === undefined || body.notThisMac === undefined, "Send networkMac or notThisMac, not both."); // not shown: readBody answers with its own

export async function GET(request: Request, context: Ctx) {
  return withSession(request, async (session) => {
    const { id } = await context.params;
    return Response.json({ device: await getPairedDevice(session, id) });
  });
}

/**
 * An administrator renames a device, changes an agent's scope, or chooses the device on the network a
 * paired app runs on (`networkMac`) or says a device isn't it (`notThisMac`). A child's phone (FamilyFi Me) tells
 * its own Screen Time permission, `protection`, and what its Screen Time routine applied, `routine` (null when it no longer
 * follows this house's routine), and nothing else; no one else may set it.
 */
export async function PATCH(request: Request, context: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await context.params;
    // Anyone but an administrator or the device itself is turned away before its body is read.
    if (!isAdministrator(session) && session.deviceId !== id) return jsonError(request, 403, "administrator_required", say("errors.administratorRequired"));
    const parsed = await readBody(request, Update, say("errors.pairedDeviceUpdateFields"));
    if (!parsed.ok) return parsed.response;
    const { protection, routine, networkMac, notThisMac, ...update } = parsed.data;
    if (protection !== undefined || routine !== undefined) {
      if (networkMac !== undefined || notThisMac !== undefined) return jsonError(request, 403, "administrator_required", say("errors.administratorRequired"));
      // Both may come together. Each setter checks the same thing first (the phone itself, FamilyFi Me,
      // still paired, nothing else in the body), so a caller the first turns away writes nothing.
      let device = null;
      if (protection !== undefined) device = await setMeProtection(session, id, protection, update);
      if (routine !== undefined) device = await setMeRoutineReport(session, id, routine, update);
      return Response.json({ device });
    }
    return Response.json({ device: await updatePairedDevice(session, id, { ...update, networkMac, notThisMac }) });
  });
}

/** `?remove=true` (administrator only) deletes the record instead of revoking it. */
export async function DELETE(request: Request, context: Ctx) {
  return withMutation(request, async (session) => {
    const { id } = await context.params;
    await revokePairedDevice(session, id, new URL(request.url).searchParams.get("remove") === "true");
    return Response.json({ ok: true });
  });
}
