/**
 * Setup's step ids and how the household records them, apart from Setup's rows so the household's
 * state (and FamilyFi Me, which reads it) reaches no more of FamilyFi than these.
 */

/**
 * The steps that finish setting a household up, in the order Setup lists them. Each has a lasting
 * id: a step once done or skipped is recorded by it and stays so, and a step a later release adds
 * brings Setup back with only that step.
 */
export const SETUP_STEP_IDS = ["timezone", "devices", "privateAddresses", "protection", "logins", "phone"] as const;
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

/** A step as the household records it: still to do, done, or skipped. */
export type SetupStepState = "todo" | "done" | "skipped";
export type SetupStep = { id: string; state: SetupStepState };
/** The household's Setup, as `GET /settings/household` serves it to a browser and the full app. */
export type HouseholdSetup = { steps: SetupStep[] };
