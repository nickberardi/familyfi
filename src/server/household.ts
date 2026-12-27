import { Prisma, type Household } from "@prisma/client";
import { say } from "@/i18n/message";
import { householdTimezone } from "@/lib/household-state";
import { consoleArea, houseArea, type HouseArea } from "@/lib/house-area";
import { enqueueChange } from "./changes";
import { chooseFamilyfiComputer, dismissFamilyfiNotice, publicFamilyfiComputer } from "./familyfi-computer";
import { prisma } from "./db";
import { ApiError } from "./http";
import { storedQuarantineBlocking } from "./quarantine";
import { setRouteLookup } from "./lookup";
import { setQuarantineEnforced } from "./rules";
import { rescheduleAutoUpdate } from "./updater";
import { rescheduleUpstreamProbe } from "./upstream/schedule";
import { currentHouseholdId } from "./household-context";
import { demoModeEnabled } from "./env";
import { assertSkippable, householdSetup, skipSetupStep } from "./setup-steps";

/** The one household this deployment serves. */
export function loadHousehold(): Promise<Household> {
  return prisma().household.findUniqueOrThrow({
    where: { id: currentHouseholdId() },
  });
}

/**
 * Household settings as `GET /settings/household` serves them. The house's area and Wi-Fi names say
 * where the family lives, so an agent, which reads household settings too, never receives them.
 */
async function publicHousehold(
  household: Household,
  options: { withHouse?: boolean } = { withHouse: true },
) {
  const live = await storedQuarantineBlocking();
  const familyfiComputer = publicFamilyfiComputer(household);
  return {
    ...(options.withHouse === false
      ? {}
      : {
          area: houseArea(household),
          wifiNames: household.wifiNames,
          // Where the console's map puts the house, offered to fill the area in, where FamilyFi could read it.
          ...(consoleArea(household) ? { consoleArea: consoleArea(household) } : {}),
        }),
    timezone: household.timezone,
    // The UniFi console's own time zone, offered beside the household's, where FamilyFi could read it.
    ...(household.consoleTimezone ? { consoleTimezone: household.consoleTimezone } : {}),
    revision: household.revision,
    quarantineEnforced: household.quarantineEnforced,
    quarantineObservedEnabled: live.observedEnabled,
    quarantinePolicyCount: live.policyCount,
    displayName: household.displayName,
    alertsRelay: household.alertsRelayEnabled,
    routeLookup: household.routeLookupEnabled,
    askTimeoutMinutes: household.askTimeoutMinutes,
    askWaitMinutes: household.askWaitMinutes,
    askAheadMinutes: household.askAheadMinutes,
    // The computer FamilyFi runs on; left out until FamilyFi knows anything about it.
    ...(familyfiComputer ? { familyfiComputer } : {}),
    // Setup's steps, for the administrator's own screens; the demo has nothing to set up.
    ...(options.withHouse === false || demoModeEnabled() ? {} : { setup: await householdSetup(household) }),
  };
}

export async function getHouseholdSettings(
  options: { withHouse?: boolean } = { withHouse: true },
) {
  return publicHousehold(await loadHousehold(), options);
}

export async function updateHouseholdSettings(input: {
  timezone?: string;
  displayName?: string;
  quarantineEnforced?: boolean;
  alertsRelay?: boolean;
  /** Whether devices may find this home through FamilyFi's lookup service (src/server/lookup.ts). */
  routeLookup?: boolean;
  askTimeoutMinutes?: number;
  askWaitMinutes?: number;
  askAheadMinutes?: number;
  /** The house's area; null clears it. */
  area?: HouseArea | null;
  /** The computer FamilyFi runs on, or null when it isn't a device FamilyFi sees; or that Devices' notice was read. */
  familyfiComputer?: { mac?: string | null; noticeSeen?: true };
  /** One of Setup's steps the household skips (src/lib/setup-steps.ts). */
  skipSetupStep?: string;
}) {
  if (input.timezone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: input.timezone });
    } catch {
      throw new ApiError(400, "invalid_timezone", say("errors.timezoneInvalid"));
    }
  }
  const skip = input.skipSetupStep;
  if (skip !== undefined) {
    // A skip alone changes nothing on the gateway; its change is the household's, as every write here has one.
    if (Object.entries(input).every(([key, value]) => key === "skipSetupStep" || value === undefined)) {
      await skipSetupStep(skip);
      return { household: await publicHousehold(await loadHousehold()), change: await enqueueChange("household") };
    }
    // With other fields, it is recorded once they are saved, so a refused request skips nothing.
    assertSkippable(skip);
  }
  const data = {
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(input.displayName !== undefined
      ? { displayName: input.displayName }
      : {}),
    ...(input.alertsRelay !== undefined
      ? { alertsRelayEnabled: input.alertsRelay }
      : {}),
    ...(input.askTimeoutMinutes !== undefined
      ? { askTimeoutMinutes: input.askTimeoutMinutes }
      : {}),
    ...(input.askWaitMinutes !== undefined
      ? { askWaitMinutes: input.askWaitMinutes }
      : {}),
    ...(input.askAheadMinutes !== undefined
      ? { askAheadMinutes: input.askAheadMinutes }
      : {}),
    ...(input.area !== undefined
      ? {
          houseLatitude: input.area?.latitude ?? null,
          houseLongitude: input.area?.longitude ?? null,
          houseRadiusMeters: input.area?.radiusMeters ?? null,
        }
      : {}),
  };
  if (input.familyfiComputer?.mac !== undefined) await chooseFamilyfiComputer(input.familyfiComputer.mac);
  if (input.familyfiComputer?.noticeSeen) await dismissFamilyfiNotice();
  // The same switch as the built-in quarantine rule's: turning it off ends a pause on it.
  const household =
    input.quarantineEnforced !== undefined
      ? await setQuarantineEnforced(input.quarantineEnforced, data)
      : await prisma().household.update({
          where: { id: currentHouseholdId() },
          data,
        });
  // Turned off, nothing more leaves for the relay, including alerts already waiting. What each child's
  // phone was sent of its routine is forgotten too, keeping when: a change may have been waiting, or the
  // phone may read another routine meanwhile, so once Alerts are on again it is sent as it is then.
  // Phones first: that waits for a sweep writing one, whose alert the delete then sees.
  if (input.alertsRelay === false)
    await prisma().$transaction([
      prisma().pairedDevice.updateMany({ where: { clientType: "me" }, data: { routineSent: Prisma.DbNull } }),
      prisma().alertEvent.deleteMany({ where: { sentAt: null } }),
    ]);
  if (input.routeLookup !== undefined) await setRouteLookup(input.routeLookup);
  const change = await enqueueChange(
    input.quarantineEnforced !== undefined ? "quarantine" : "household",
  );
  // Both schedules are kept in the household's time zone.
  if (input.timezone) {
    rescheduleUpstreamProbe();
    rescheduleAutoUpdate();
  }
  if (skip !== undefined) await skipSetupStep(skip);
  return { household: await publicHousehold(input.routeLookup !== undefined || skip !== undefined ? await loadHousehold() : household), change };
}

/**
 * The household's time zone, and how long before a block FamilyFi Me's heads-up comes (and the
 * person can ask), as a session reads them.
 */
export async function sessionHousehold(): Promise<{
  timezone: string;
  askAheadMinutes: number;
}> {
  const household = await prisma().household.findUnique({
    where: { id: currentHouseholdId() },
    select: { timezone: true, askAheadMinutes: true },
  });
  return {
    timezone: householdTimezone(household),
    askAheadMinutes: household?.askAheadMinutes ?? 5,
  };
}
