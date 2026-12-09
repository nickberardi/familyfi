/**
 * Changing the mock's setup profile (issue 618, step 2), in `dev` and `test` only. It behaves exactly
 * like a real provider switch: rules are dropped as `ruleAfterSwitch` says, and only Household
 * protections' Block workarounds pick is kept. Settings › Providers (`PUT /settings/providers/{capability}`)
 * and tests call it.
 *
 * The profile is saved as a provider settings row of its own (`mock_profile`, not a capability), so it
 * survives a restart: boot reads it back with `loadMockProfile`. Nothing else reads that row.
 */

import { enqueueChange } from "../changes";
import { writeSwitchRules } from "../content-filtering-settings";
import { prisma } from "../db";
import { MOCK_PLUGIN_ID } from "../filters/plugins/mock/plugin";
import { activeMockProfile, MOCK_PROFILES, mockProfile, setActiveMockProfile } from "../filters/plugins/mock/profiles";
import { activePlugin, mockProvidersEnabled } from "../filters/registry";
import { currentHouseholdId } from "../household-context";
import { ApiError } from "../http";
import { withReconcileLock } from "../reconciliation";
import { contentFilteringSettings } from "./settings";

/** The provider settings row that holds the mock's profile. */
export const MOCK_PROFILE_SETTING = "mock_profile";

/** Why the mock can't filter content under a profile without a content filter. */
export const NO_MOCK_CONTENT_FILTER = "This profile has no content filter. Choose UniFi for content filtering first, or another profile.";

/** Whether the mock filters content under this profile, itself or through the profile it pairs with. */
export function profileFiltersContent(name: string): boolean {
  const profile = mockProfile(name);
  return Boolean(profile.contentFiltering ?? (profile.rest ? mockProfile(profile.rest).contentFiltering : null));
}

/** Reads the saved profile back into this process; in `prod` and `demo` the mock never runs. */
export async function loadMockProfile(householdId = currentHouseholdId()) {
  if (!mockProvidersEnabled()) return;
  const row = await prisma().providerSetting.findUnique({ where: { householdId_capability: { householdId, capability: MOCK_PROFILE_SETTING } } });
  const name = (row?.settings as { profile?: unknown } | undefined)?.profile;
  setActiveMockProfile(typeof name === "string" && MOCK_PROFILES[name] ? name : null);
}

export async function switchMockProfile(name: string | null) {
  if (!mockProvidersEnabled()) throw new ApiError(409, "provider_not_choosable", "The mock runs only in development and tests.");
  if (name && !MOCK_PROFILES[name]) throw new ApiError(400, "mock_profile_unknown", "The mock has no profile with that name.");
  if ((activeMockProfile()?.name ?? null) === name) return { profile: name, change: null };
  // The mock content filter takes its limits from the profile, so a profile without one can't run it.
  if (name && !profileFiltersContent(name) && activePlugin(await contentFilteringSettings()).id === MOCK_PLUGIN_ID) {
    throw new ApiError(409, "provider_not_choosable", NO_MOCK_CONTENT_FILTER);
  }
  const householdId = currentHouseholdId();
  await withReconcileLock(async () => {
    await prisma().$transaction(async (tx) => {
      await writeSwitchRules(tx);
      const where = { householdId_capability: { householdId, capability: MOCK_PROFILE_SETTING } };
      if (name) {
        await tx.providerSetting.upsert({ where, create: { householdId, capability: MOCK_PROFILE_SETTING, providerId: MOCK_PLUGIN_ID, settings: { profile: name } }, update: { settings: { profile: name } } });
      } else {
        await tx.providerSetting.deleteMany({ where: { householdId, capability: MOCK_PROFILE_SETTING } });
      }
    });
    setActiveMockProfile(name);
  }, { busy: () => new ApiError(409, "sync_running", "A sync is still running. Try again in a minute.") });
  return { profile: name, change: await enqueueChange("content_filtering") };
}
