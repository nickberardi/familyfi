/**
 * Settings › Providers (issue 620, PR13): which provider serves each capability, what the setup can't
 * do, and what a switch drops. Content filtering is a real choice, made through
 * `content-filtering-settings.ts`; discovery, network blocking and health stay UniFi's for now, and a
 * change to them is refused. Reads come from provider settings; no stored secret is read here.
 */

import { z } from "zod";
import { SWITCH_WARNING } from "@/lib/content-filtering";
import { PROTECTIONS_RULE_ID } from "@/lib/rules";
import { getContentFiltering, updateContentFiltering } from "./content-filtering-settings";
import { prisma } from "./db";
import { UNIFI_PLUGIN_ID } from "./filters/plugins/unifi/plugin";
import { reviewedPlugin } from "./filters/registry";
import { ApiError } from "./http";
import type { Capability } from "./plugins/interface";
import { currentLimits } from "./plugins/limits";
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
    /** Sent once the administrator has read the switching warning. */
    confirmSwitch: z.boolean().optional(),
  })
  .strict()
  .refine((body) => !(body.providerId && body.source), "Send a provider id or a plugin's code, not both.");

type Summary = { id: string; name: string; version: string };

function unifi(): Summary {
  const reviewed = reviewedPlugin(UNIFI_PLUGIN_ID);
  return { id: UNIFI_PLUGIN_ID, name: reviewed?.name ?? "UniFi", version: reviewed?.version ?? "" };
}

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
      if (capability === "content_filtering") {
        const { id, name, version, reviewed } = contentFiltering.active;
        return {
          capability,
          provider: { id, name, version, reviewed },
          candidates: contentFiltering.plugins.map(({ id, name, version }) => ({ id, name, version, reviewed: true })),
          choosable: true,
          cannotDo: cannotDo(capability),
          rulesDropped: dropped,
        };
      }
      // Only UniFi serves these today: a household without a gateway yet has no provider.
      const provider = (await providerFor(capability)) ? { ...unifi(), reviewed: true } : null;
      return { capability, provider, candidates: [{ ...unifi(), reviewed: true }], choosable: false, cannotDo: cannotDo(capability), rulesDropped: [] };
    }),
  );
}

export async function getProviders() {
  return { providers: await listProviders(), switchWarning: SWITCH_WARNING };
}

/** Saves a capability's provider or its settings; only content filtering may change for now. */
export async function updateProvider(capability: string, input: z.infer<typeof ProviderWriteBody>) {
  if (!(CAPABILITIES as readonly string[]).includes(capability)) throw new ApiError(404, "not_found", "FamilyFi has no such capability.");
  if (capability !== "content_filtering") {
    throw new ApiError(409, "provider_not_choosable", "Only UniFi does this for now. Other providers are coming later.");
  }
  const { change } = await updateContentFiltering({ pluginId: input.providerId, source: input.source, values: input.values, confirmSwitch: input.confirmSwitch });
  const provider = (await listProviders()).find((entry) => entry.capability === capability)!;
  return { provider, change };
}
