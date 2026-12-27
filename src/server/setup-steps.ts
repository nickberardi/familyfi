import type { Household, Prisma } from "@prisma/client";
import { say } from "@/i18n/message";
import { isSetupStepId, liveSetupDone, SETUP_STEP_IDS, SKIPPABLE_SETUP_STEPS, type HouseholdSetup, type SetupStepId } from "@/lib/setup-steps";
import { listAccounts } from "./accounts";
import { prisma } from "./db";
import { publicDevices } from "./devices";
import { ApiError } from "./http";
import { currentHouseholdId } from "./household-context";
import { demoModeEnabled } from "./env";
import { listRules } from "./rules";

/** What the household recorded: each step done or skipped, by its id. */
type Recorded = Partial<Record<string, "done" | "skipped">>;

function recorded(household: Pick<Household, "setupSteps">): Recorded {
  const value = household.setupSteps;
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Recorded) : {};
}

/**
 * The household's Setup: every step it has recorded, and every other step FamilyFi can tell about
 * now, in order. A step done now is recorded here, so it stays done whatever happens later; Devices
 * and Checkup flag what comes up after. Once every step is recorded nothing is read again.
 */
export async function householdSetup(household: Pick<Household, "timezone" | "consoleTimezone" | "setupSteps">): Promise<HouseholdSetup> {
  const stored = recorded(household);
  // The time zone can't be told before the console's is read; with nothing else open there is nothing to read.
  const open = SETUP_STEP_IDS.filter((id) => !stored[id] && (id !== "timezone" || household.consoleTimezone));
  const live = open.length ? await liveDone(household) : null;
  const newly = open.filter((id) => live?.[id] === true);
  if (newly.length) {
    // Merged in the database, under what is there, so a skip recorded meanwhile is never lost.
    Object.assign(stored, await recordSteps(Object.fromEntries(newly.map((id) => [id, "done"]))));
  }
  return {
    steps: SETUP_STEP_IDS.flatMap((id): HouseholdSetup["steps"] => {
      const state = stored[id];
      if (state) return [{ id, state }];
      // A step FamilyFi can't tell about yet (the console's time zone unread) waits off the list.
      return live?.[id] === false ? [{ id, state: "todo" }] : [];
    }),
  };
}

async function liveDone(household: Pick<Household, "timezone" | "consoleTimezone">) {
  const [devices, groups, rules, accounts, app] = await Promise.all([
    publicDevices(),
    prisma().group.findMany({ select: { id: true, kind: true } }),
    listRules(),
    listAccounts(),
    prisma().pairedDevice.findFirst({ where: { clientType: "app", revokedAt: null }, select: { id: true } }),
  ]);
  return liveSetupDone({ household, devices, groups, rules, accounts, appPaired: app !== null });
}

/** Skips one of the steps a household may skip, recording it as skipped; a step already done stays done. */
export async function skipSetupStep(id: string): Promise<void> {
  assertSkippable(id);
  await recordSteps({ [id]: "skipped" });
}

/** Refuses a step the household can't skip, before anything is written. */
export function assertSkippable(id: string): void {
  if (!isSetupStepId(id) || !SKIPPABLE_SETUP_STEPS.includes(id as SetupStepId)) {
    throw new ApiError(400, "invalid_setup_step", say("errors.setupStepNotSkipped"));
  }
}

/**
 * Records steps the household has not recorded yet, in one statement: what is recorded already wins,
 * so a step stays as it was first recorded whatever reads and skips run at once. Returns the record.
 */
async function recordSteps(steps: Recorded): Promise<Recorded> {
  const rows = await prisma().$queryRaw<{ setupSteps: unknown }[]>`
    UPDATE "Household" SET "setupSteps" = ${JSON.stringify(steps)}::jsonb || "setupSteps"
    WHERE "id" = ${currentHouseholdId()} RETURNING "setupSteps"`;
  return recorded({ setupSteps: (rows[0]?.setupSteps ?? {}) as Prisma.JsonValue });
}

/** Where a signed-in visitor to FamilyFi's front door goes: Setup while it has steps left, else Family. */
export async function homePage(): Promise<"/finish-setup" | "/family"> {
  if (demoModeEnabled()) return "/family";
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  const setup = await householdSetup(household);
  return setup.steps.some((step) => step.state === "todo") ? "/finish-setup" : "/family";
}
