/**
 * Changing the mock's setup profile (issue 618, step 2), in `dev` and `test` only. It behaves exactly
 * like a real provider switch: rules are dropped as `ruleAfterSwitch` says, and only Household
 * protections' Block workarounds pick is kept. Tests call it; the provider settings route does not yet.
 */

import { enqueueChange } from "../changes";
import { writeSwitchRules } from "../content-filtering-settings";
import { prisma } from "../db";
import { activeMockProfile, mockProfile, setActiveMockProfile } from "../filters/plugins/mock/profiles";
import { mockProvidersEnabled } from "../filters/registry";
import { ApiError } from "../http";
import { withReconcileLock } from "../reconciliation";

export async function switchMockProfile(name: string | null) {
  if (!mockProvidersEnabled()) throw new ApiError(409, "provider_not_choosable", "The mock runs only in development and tests.");
  if (name) mockProfile(name);
  if ((activeMockProfile()?.name ?? null) === name) return { profile: name, change: null };
  await withReconcileLock(async () => {
    await prisma().$transaction((tx) => writeSwitchRules(tx));
    setActiveMockProfile(name);
  }, { busy: () => new ApiError(409, "sync_running", "A sync is still running. Try again in a minute.") });
  return { profile: name, change: await enqueueChange("content_filtering") };
}
