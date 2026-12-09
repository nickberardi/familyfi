/**
 * Settings › Providers (issue 620, PR13 and PR14): which provider serves each capability, what the
 * setup can't do, and what a switch drops. Content filtering is a real choice, made through
 * `content-filtering-settings.ts`; discovery, network blocking and health stay UniFi's for now, and a
 * change to them is refused. In `dev` and `test` the mock (`familyfi.mock`) is a choice for every
 * capability, with one setup profile for the whole setup (`switchMockProfile`). Reads come from
 * provider settings; no stored secret is read here.
 */

import { z } from "zod";
import { SWITCH_WARNING } from "@/lib/content-filtering";
import { PROTECTIONS_RULE_ID } from "@/lib/rules";
import { getContentFiltering, updateContentFiltering } from "./content-filtering-settings";
import { prisma } from "./db";
import { MOCK_PLUGIN_ID } from "./filters/plugins/mock/plugin";
import { activeMockProfile, DEFAULT_MOCK_PROFILE, MOCK_PROFILES } from "./filters/plugins/mock/profiles";
import { UNIFI_PLUGIN_ID } from "./filters/plugins/unifi/plugin";
import { mockProvidersEnabled, reviewedPlugin } from "./filters/registry";
import { ApiError } from "./http";
import type { Capability } from "./plugins/interface";
import { currentLimits } from "./plugins/limits";
import { NO_MOCK_CONTENT_FILTER, profileFiltersContent, switchMockProfile } from "./plugins/mock-profile";
import { providerFor } from "./plugins/settings";

export const CAPABILITIES = ["discovery", "network_blocking", "content_filtering", "health"] as const satisfies readonly Capability[];

export const ProviderWriteBody = z
  .object({
    /** A reviewed provider to use; the current one when only `values` change. */
    providerId: z.string().min(1).max(200).optional(),
    /** An unreviewed content filter plugin: its code, one ES module. */
    source: z.string().min(1).max(500_000).optional(),
    /** The settings form's values. A secret left empty keeps the one stored. */
    values: z.record(z.string(), z.union([z.string().max(4_000), z.boolean()])).optional(),
    /** The mock's setup profile, with `providerId: "familyfi.mock"`, in `dev` and `test` only. */
    profile: z.string().min(1).max(100).optional(),
    /** Sent once the administrator has read the switching warning. */
    confirmSwitch: z.boolean().optional(),
  })
  .strict()
  .refine((body) => !(body.providerId && body.source), "Send a provider id or a plugin's code, not both.");

type Summary = { id: string; name: string; version: string };

function summary(id: string, fallback: string): Summary & { reviewed: true } {
  const reviewed = reviewedPlugin(id);
  return { id, name: reviewed?.name ?? fallback, version: reviewed?.version ?? "", reviewed: true };
}

const unifi = () => summary(UNIFI_PLUGIN_ID, "UniFi");
const mock = () => summary(MOCK_PLUGIN_ID, "Mock (development)");

/** Every capability, with its provider, the candidates, what the setup can't do and what a switch drops. */
export async function listProviders() {
  const [limits, contentFiltering, dropped] = await Promise.all([
    currentLimits(),
    getContentFiltering(),
    prisma().rule.findMany({ where: { kind: "filter", id: { not: PROTECTIONS_RULE_ID } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const cannotDo = (capability: Capability) =>
    limits.flatMap((limit) => (limit.capability === capability && limit.refusal ? [{ subject: limit.subject, ...limit.refusal }] : []));
  return Promise.all(
    CAPABILITIES.map(async (capability) => {
      const profile = mockProvidersEnabled() ? (activeMockProfile()?.name ?? null) : null;
      if (capability === "content_filtering") {
        const { id, name, version, reviewed } = contentFiltering.active;
        return {
          capability,
          provider: { id, name, version, reviewed },
          candidates: contentFiltering.plugins.map(({ id, name, version }) => ({ id, name, version, reviewed: true })),
          choosable: true,
          cannotDo: cannotDo(capability),
          rulesDropped: dropped,
          ...(mockProvidersEnabled() ? { profile } : {}),
        };
      }
      if (mockProvidersEnabled()) {
        // In dev and test the mock is a choice; choosing it, or its profile, is a switch that drops rules.
        const provider = profile ? mock() : (await providerFor(capability)) ? unifi() : null;
        return { capability, provider, candidates: [unifi(), mock()], choosable: true, cannotDo: cannotDo(capability), rulesDropped: dropped, profile };
      }
      // Only UniFi serves these today: a household without a gateway yet has no provider.
      const provider = (await providerFor(capability)) ? unifi() : null;
      return { capability, provider, candidates: [unifi()], choosable: false, cannotDo: cannotDo(capability), rulesDropped: [] };
    }),
  );
}

export async function getProviders() {
  const providers = await listProviders();
  const mockProfiles = mockProvidersEnabled() ? { mockProfiles: Object.values(MOCK_PROFILES).map(({ name, description }) => ({ name, description })) } : {};
  return { providers, switchWarning: SWITCH_WARNING, ...mockProfiles };
}

/**
 * Saves a capability's provider or its settings; only content filtering may change, except in `dev`
 * and `test`, where every capability may switch to the mock and back, with the mock's profile.
 */
export async function updateProvider(capability: string, input: z.infer<typeof ProviderWriteBody>) {
  if (!(CAPABILITIES as readonly string[]).includes(capability)) throw new ApiError(404, "not_found", "FamilyFi has no such capability.");
  const dev = mockProvidersEnabled();
  if (capability !== "content_filtering" && !dev) {
    throw new ApiError(409, "provider_not_choosable", "Only UniFi does this for now. Other providers are coming later.");
  }
  if (input.profile !== undefined && (!dev || input.providerId !== MOCK_PLUGIN_ID)) throw new ApiError(400, "invalid_request", "A profile goes only with the mock.");
  if (input.profile !== undefined && !MOCK_PROFILES[input.profile]) throw new ApiError(400, "mock_profile_unknown", "The mock has no profile with that name.");

  let change = null;
  if (capability === "content_filtering") {
    if (input.providerId === MOCK_PLUGIN_ID && !profileFiltersContent(input.profile ?? activeMockProfile()?.name ?? DEFAULT_MOCK_PROFILE)) {
      throw new ApiError(409, "provider_not_choosable", NO_MOCK_CONTENT_FILTER);
    }
    change = (await updateContentFiltering({ pluginId: input.providerId, source: input.source, values: input.values, confirmSwitch: input.confirmSwitch })).change;
    if (input.profile !== undefined) change = (await switchProfile(input.profile, input.confirmSwitch)) ?? change;
  } else {
    if (input.source || input.values) throw new ApiError(400, "invalid_request", "This capability has no settings here.");
    if (input.providerId && input.providerId !== MOCK_PLUGIN_ID && input.providerId !== UNIFI_PLUGIN_ID) {
      throw new ApiError(400, "plugin_unknown", "FamilyFi has no provider with that id. Choose one from the list.");
    }
    // One profile stands for the whole setup: the mock for one of these is the mock for all three.
    const current = activeMockProfile()?.name ?? null;
    const next = input.providerId === MOCK_PLUGIN_ID ? (input.profile ?? current ?? DEFAULT_MOCK_PROFILE) : input.providerId === UNIFI_PLUGIN_ID ? null : current;
    change = await switchProfile(next, input.confirmSwitch);
  }
  const provider = (await listProviders()).find((entry) => entry.capability === capability)!;
  return { provider, change };
}

/** Switches the mock's profile once the administrator has read the warning; null when nothing changes. */
async function switchProfile(name: string | null, confirmed: boolean | undefined) {
  if ((activeMockProfile()?.name ?? null) === name) return null;
  if (!confirmed) throw new ApiError(409, "plugin_switch_unconfirmed", SWITCH_WARNING);
  return (await switchMockProfile(name)).change;
}
