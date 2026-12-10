import { jsonWithETag } from "@/server/http";
import { z } from "zod";
import { readBody, withMutation, withSession } from "@/server/guard";
import {
  getHouseholdSettings,
  updateHouseholdSettings,
} from "@/server/household";
import { HouseAreaSchema } from "@/lib/house-area";
import { isFullApp } from "@/server/device-scope";

const Body = z
  .object({
    timezone: z.string().min(1).optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
    quarantineEnforced: z.boolean().optional(),
    alertsRelay: z.boolean().optional(),
    /** Whether devices may find this home through FamilyFi's lookup service. */
    routeLookup: z.boolean().optional(),
    /** How long a child's ask waits for an answer, 5 minutes to a day. */
    askTimeoutMinutes: z.number().int().min(5).max(1440).optional(),
    /** How long after a Not now a child can ask again, up to a day. */
    askWaitMinutes: z.number().int().min(0).max(1440).optional(),
    /** How long before a block FamilyFi Me's heads-up comes, and how early a child can ask: off (0) to 30 minutes. */
    askAheadMinutes: z.number().int().min(0).max(30).optional(),
    /** The house's area, which phones use to tell which of a family's houses they are at; null clears it. */
    area: HouseAreaSchema.nullable().optional(),
    /** The computer FamilyFi runs on (null: it isn't a device FamilyFi sees), or that Devices' notice about it was read. */
    familyfiComputer: z
      .object({ mac: z.string().min(1).nullable().optional(), noticeSeen: z.literal(true).optional() })
      .strict()
      .refine((value) => value.mac !== undefined || value.noticeSeen !== undefined, { message: "mac or noticeSeen is required." })
      .optional(),
    /** One of Setup's steps the household skips; only the optional ones can be. */
    skipSetupStep: z.string().min(1).max(64).optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    {
      message:
        "timezone, displayName, quarantineEnforced, alertsRelay, routeLookup, askTimeoutMinutes, askWaitMinutes, askAheadMinutes, area, familyfiComputer or skipSetupStep is required.",
    },
  );

export async function GET(request: Request) {
  return withSession(request, async (session) =>
    jsonWithETag(request, {
      household: await getHouseholdSettings({
        withHouse: !session.device || isFullApp(session.device),
      }),
    }),
  );
}

export async function PUT(request: Request) {
  return withMutation(
    request,
    async () => {
      const parsed = await readBody(
        request,
        Body,
        "timezone, displayName, quarantineEnforced, alertsRelay, routeLookup, askTimeoutMinutes, askWaitMinutes, askAheadMinutes, area, familyfiComputer or skipSetupStep is required.",
      );
      if (!parsed.ok) return parsed.response;
      return Response.json(await updateHouseholdSettings(parsed.data));
    },
    { demoLock: true },
  );
}
