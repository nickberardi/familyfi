/**
 * Settings › Content filtering: which plugin the household filters through, its settings form, and
 * switching to another. Switching warns first, then removes everything the old plugin made in its
 * service, and carries no rules over: the parent sets filter rules up again (core case C12).
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import { ruleAfterSwitch, SWITCH_WARNING } from "@/lib/content-filtering";
import { PROTECTIONS_RULE_ID } from "@/lib/rules";
import { enqueueChange } from "./changes";
import { prisma } from "./db";
import { UnsupportedInterfaceVersion } from "./filters/adapters";
import { databaseStore, deregisterPlugin } from "./filters/apply";
import type { SettingsForm } from "./filters/plugin";
import { UNIFI_PLUGIN_ID } from "./filters/plugins/unifi/plugin";
import { NEXTDNS_PLUGIN_ID, NEXTDNS_SETTINGS } from "./filters/plugins/nextdns/plugin";
import { NEXTDNS_HOST } from "./filters/plugins/nextdns/api";
import {
  activePlugin,
  openPlugin,
  pluginSecrets,
  pluginSettings,
  reviewedPlugin,
  reviewedPlugins,
  secretColumns,
  splitValues,
  usesUnifi,
  type PluginValues,
} from "./filters/registry";
import { inspectPlugin } from "./filters/sandbox";
import { currentHouseholdId } from "./household-context";
import { contentFilteringSettings, unifiConnectionSettings, writeContentFiltering } from "./plugins/settings";
import { ApiError } from "./http";
import { gatewayHosts, mockGateway, syncClient, withReconcileLock } from "./reconciliation";


export const ContentFilteringBody = z
  .object({
    /** A reviewed plugin to use; the current one when only `values` change. */
    pluginId: z.string().min(1).max(200).optional(),
    /** An unreviewed plugin: its code, one ES module. */
    source: z.string().min(1).max(500_000).optional(),
    /** The settings form's values. A secret left empty keeps the one stored. */
    values: z.record(z.string(), z.union([z.string().max(4_000), z.boolean()])).optional(),
    /** Sent once the administrator has read the switching warning. */
    confirmSwitch: z.boolean().optional(),
  })
  .strict()
  .refine((body) => !(body.pluginId && body.source), "Send a plugin id or a plugin's code, not both.");

export type ContentFilteringWrite = z.infer<typeof ContentFilteringBody>;

type PluginSummary = { id: string; name: string; version: string; description: string; interfaceVersion: number; reviewed: boolean; hosts: string[]; settings: SettingsForm };

/** The form a reviewed plugin draws: UniFi and the mock filter need nothing beyond the gateway's key. */
const REVIEWED_FORM: SettingsForm = { fields: [] };

/** A reviewed plugin's form: NextDNS asks for its API key; the others need nothing. */
function reviewedForm(id: string): SettingsForm {
  return id === NEXTDNS_PLUGIN_ID ? NEXTDNS_SETTINGS : REVIEWED_FORM;
}

/** The household, with its content filter read from provider settings (issue 606 part B), not its old columns. */
async function household() {
  const [row, contentFiltering] = await Promise.all([prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } }), contentFilteringSettings()]);
  return { ...row, ...contentFiltering };
}

/** Turns a plugin that can't be run into the plain message the administrator reads. */
async function inspect(source: string) {
  try {
    return await inspectPlugin(source);
  } catch (error) {
    if (error instanceof UnsupportedInterfaceVersion) throw new ApiError(400, "plugin_version_unsupported", error.message);
    throw new ApiError(400, "plugin_refused", error instanceof Error ? error.message : "The plugin couldn't be started.");
  }
}

export async function getContentFiltering() {
  const current = await household();
  const active = activePlugin(current);
  const reviewed = reviewedPlugin(active.id);
  let summary: PluginSummary;
  if (current.filterPluginSource) {
    const manifest = await inspect(current.filterPluginSource).catch(() => null);
    summary = {
      id: active.id,
      name: active.id,
      version: active.version,
      description: "",
      interfaceVersion: manifest?.interfaceVersion ?? 1,
      reviewed: false,
      hosts: [...(manifest?.capabilities.hosts ?? [])],
      settings: manifest?.settings ?? REVIEWED_FORM,
    };
  } else {
    summary = {
      id: active.id,
      name: reviewed?.name ?? active.id,
      version: active.version,
      description: reviewed?.description ?? "",
      interfaceVersion: reviewed?.interfaceVersion ?? 1,
      reviewed: true,
      hosts: active.id === UNIFI_PLUGIN_ID ? gatewayHosts(current) : active.id === NEXTDNS_PLUGIN_ID ? [NEXTDNS_HOST] : [],
      settings: reviewedForm(active.id),
    };
  }
  const settings = pluginSettings(current);
  const secrets = pluginSecrets(current);
  // Secrets never leave the server: only whether each one is set.
  const values: PluginValues = {};
  for (const field of summary.settings.fields) {
    if (field.kind === "secret") continue;
    if (settings[field.key] !== undefined) values[field.key] = settings[field.key]!;
  }
  return {
    active: { ...summary, values, secretsSet: summary.settings.fields.filter((field) => field.kind === "secret" && secrets[field.key]).map((field) => field.key) },
    plugins: reviewedPlugins().map(({ id, name, version, description, interfaceVersion }) => ({ id, name, version, description, interfaceVersion })),
    switchWarning: SWITCH_WARNING,
  };
}

/** An unreviewed plugin's manifest, for the warning before it is installed. */
export async function inspectContentFilterPlugin(source: string) {
  const manifest = await inspect(source);
  if (reviewedPlugin(manifest.id)) throw new ApiError(400, "plugin_refused", "This plugin uses the id of a plugin FamilyFi has reviewed. Install the reviewed one from the list instead.");
  return { id: manifest.id, interfaceVersion: manifest.interfaceVersion, reviewed: false, hosts: [...manifest.capabilities.hosts], settings: manifest.settings ?? REVIEWED_FORM };
}

/** The plugin's secrets, newly encrypted for provider settings; none when there are none. */
function encryptedSecret(secrets: Record<string, string>) {
  const columns = secretColumns(secrets);
  return columns.filterPluginSecretCiphertext ? { ciphertext: columns.filterPluginSecretCiphertext, iv: columns.filterPluginSecretIv!, authTag: columns.filterPluginSecretAuthTag! } : null;
}

type Tx = Parameters<Parameters<ReturnType<typeof prisma>["$transaction"]>[0]>[0];

/**
 * The rule writes of a provider switch, inside the switch's transaction: no rule carries over
 * (`ruleAfterSwitch`) but Household protections, which keeps only Block workarounds. A switch of the
 * mock's profile (issue 618, step 2) is a provider switch too and drops the same.
 */
export async function writeSwitchRules(tx: Tx) {
  const protections = await tx.rule.findUnique({ where: { id: PROTECTIONS_RULE_ID } });
  const kept = protections && ruleAfterSwitch(protections);
  if (kept) await tx.rule.update({ where: { id: PROTECTIONS_RULE_ID }, data: { picks: kept.picks, sitesDeny: kept.sitesDeny, sitesAllow: kept.sitesAllow, askable: kept.askable } });
  await tx.rule.deleteMany({ where: { kind: "filter", id: { not: PROTECTIONS_RULE_ID } } });
}

export async function updateContentFiltering(input: ContentFilteringWrite) {
  const current = await household();
  const active = activePlugin(current);
  const target = input.source
    ? await inspectContentFilterPlugin(input.source)
    : { id: input.pluginId ?? active.id, settings: reviewedForm(input.pluginId ?? active.id), version: "" };
  if (!input.source && !reviewedPlugins().some((plugin) => plugin.id === target.id) && target.id !== active.id) {
    throw new ApiError(400, "plugin_unknown", "FamilyFi has no plugin with that id. Choose one from the list.");
  }
  const form = input.source || target.id !== active.id ? target.settings : current.filterPluginSource ? ((await inspect(current.filterPluginSource)).settings ?? REVIEWED_FORM) : reviewedForm(active.id);
  const { settings, secrets } = splitValues(form, input.values ?? {});

  if (target.id === active.id && !input.source) {
    // The same plugin: its settings change; a secret sent empty keeps the stored one.
    const kept = { ...pluginSecrets(current) };
    for (const [key, value] of Object.entries(secrets)) if (value) kept[key] = value;
    await prisma().$transaction((tx) =>
      writeContentFiltering(tx, { providerId: active.id, providerVersion: current.filterPluginVersion, source: current.filterPluginSource, values: settings, secret: encryptedSecret(kept) }),
    );
    return { contentFiltering: await getContentFiltering(), change: await enqueueChange("content_filtering") };
  }

  if (!input.confirmSwitch) throw new ApiError(409, "plugin_switch_unconfirmed", SWITCH_WARNING);
  await withReconcileLock(async () => {
    // The old plugin removes what it made before anything else changes; if it can't, nothing does.
    if (!usesUnifi(current)) {
      try {
        const plugin = await openPlugin(current, { client: await syncClient(current), siteId: (await unifiConnectionSettings())?.siteId ?? "", timezone: current.timezone, mockGateway: mockGateway() });
        try {
          await deregisterPlugin(plugin!, databaseStore(active.id), { code: "deregister", serviceText: "FamilyFi: switched to another content filter", changeId: `switch-${Date.now()}` });
        } finally {
          plugin!.close();
        }
      } catch (error) {
        throw new ApiError(409, "previous_plugin_unreachable", `FamilyFi couldn't remove what it set up in the current service, so nothing was switched. ${error instanceof Error ? error.message : ""}`.trim());
      }
    }
    await prisma().$transaction(async (tx) => {
      // Leaving UniFi, the next pass removes the policies these rules had.
      await writeSwitchRules(tx);
      // Records from before the neutral store (issue 618): nothing writes them now, so they go with the plugin.
      await tx.filterPluginObject.deleteMany({ where: { pluginId: active.id } });
      await tx.providerObject.deleteMany({ where: { providerId: active.id, scope: "" } });
      await writeContentFiltering(tx, {
        providerId: target.id,
        // An unreviewed plugin has no published version: its code's hash names the one installed.
        providerVersion: input.source ? `sha256:${createHash("sha256").update(input.source).digest("hex").slice(0, 12)}` : (reviewedPlugin(target.id)?.version ?? null),
        source: input.source ?? null,
        values: settings,
        secret: encryptedSecret(secrets),
      });
    });
  }, { busy: () => new ApiError(409, "sync_running", "A sync is still running. Try again in a minute.") });
  return { contentFiltering: await getContentFiltering(), change: await enqueueChange("content_filtering") };
}
