/**
 * The content filter plugin registry: which plugin a household uses, one at a time, and how
 * FamilyFi runs it. The household stores the plugin's id and version, its settings, and its secret
 * settings encrypted the same way as the UniFi key. A household with none stored uses UniFi, so
 * every household from before plugins keeps working with nothing to do.
 *
 * Reviewed plugins ship with FamilyFi and are listed in `plugins/index.json`; they run in FamilyFi's
 * own process. A plugin an administrator installs that isn't on that list runs in a process of its
 * own (`sandbox.ts`), reaching only the hosts it declares and seeing only its own credentials.
 */

import type { Household } from "@prisma/client";
import { decryptSecret, encryptSecret } from "../crypto";
import { familyfiMode } from "../env";
import type { UnifiClient } from "../unifi/client";
import { MockUnifiClient } from "../unifi/mock";
import { adapt, type HostedPlugin } from "./adapters";
import index from "./plugins/index.json";
import { MOCK_PLUGIN_ID, MockContentFilterPlugin } from "./plugins/mock/plugin";
import { UNIFI_PLUGIN_ID, unifiOfferOf } from "./plugins/unifi/plugin";
import { NEXTDNS_PLUGIN_ID, NextDnsContentFilterPlugin } from "./plugins/nextdns/plugin";
import { fetchNextDnsApi, type NextDnsApi } from "./plugins/nextdns/api";
import { NextDnsSimulator } from "./plugins/nextdns/simulator";
import { startSandboxedPlugin } from "./sandbox";
import type { SettingsForm } from "./plugin";
import type { Capability } from "../plugins/interface";

export type ReviewedPlugin = {
  id: string;
  name: string;
  version: string;
  interfaceVersion: number;
  /** The capabilities it offers (issue 618): the mock offers all four, UniFi's listed plugin content filtering. */
  capabilities: Capability[];
  description: string;
  process: "in_process";
  /** Offered only in `dev` and `test`, never in `prod` or `demo`. */
  development?: boolean;
};

export const REVIEWED_PLUGINS: readonly ReviewedPlugin[] = index.plugins as ReviewedPlugin[];
export const DEFAULT_PLUGIN_ID = UNIFI_PLUGIN_ID;

/** Whether development plugins (the mock, issue 618 step 2) are offered: in `dev` and `test` only, never in `prod` or `demo`. */
export function mockProvidersEnabled(source: Record<string, string | undefined> = process.env): boolean {
  const mode = familyfiMode(source);
  return mode === "dev" || mode === "test";
}

/** The reviewed plugins this deployment offers: development plugins only in `dev` and `test`. */
export function reviewedPlugins(source: Record<string, string | undefined> = process.env): ReviewedPlugin[] {
  return REVIEWED_PLUGINS.filter((plugin) => !plugin.development || mockProvidersEnabled(source));
}

export function reviewedPlugin(id: string): ReviewedPlugin | null {
  return REVIEWED_PLUGINS.find((plugin) => plugin.id === id) ?? null;
}

type PluginColumns = Pick<
  Household,
  "filterPluginId" | "filterPluginVersion" | "filterPluginSource" | "filterPluginSettings" | "filterPluginSecretCiphertext" | "filterPluginSecretIv" | "filterPluginSecretAuthTag"
>;

/** The household's plugin: UniFi when none is stored. */
export type ActivePlugin = { id: string; version: string; reviewed: boolean };

export function activePlugin(household: PluginColumns): ActivePlugin {
  const id = household.filterPluginId ?? DEFAULT_PLUGIN_ID;
  const reviewed = reviewedPlugin(id);
  return { id, version: household.filterPluginVersion ?? reviewed?.version ?? "", reviewed: Boolean(reviewed) && !household.filterPluginSource };
}

/** Whether the household filters through UniFi or UniFi CyberSecure, which run inside the sync pass. */
export function usesUnifi(household: PluginColumns): boolean {
  return !household.filterPluginSource && unifiOfferOf(activePlugin(household).id) !== null;
}

export type PluginValues = Record<string, string | boolean>;

/** The plugin's settings, without its secrets. */
export function pluginSettings(household: PluginColumns): PluginValues {
  const stored = household.filterPluginSettings;
  return stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as PluginValues) : {};
}

/** The plugin's secret settings, decrypted; empty when there are none. */
export function pluginSecrets(household: PluginColumns): Record<string, string> {
  if (!household.filterPluginSecretCiphertext || !household.filterPluginSecretIv || !household.filterPluginSecretAuthTag) return {};
  return JSON.parse(
    decryptSecret({
      ciphertext: Buffer.from(household.filterPluginSecretCiphertext),
      iv: Buffer.from(household.filterPluginSecretIv),
      authTag: Buffer.from(household.filterPluginSecretAuthTag),
    }),
  ) as Record<string, string>;
}

/** The columns that store `secrets`, encrypted like the UniFi key; all null for none. */
export function secretColumns(secrets: Record<string, string>) {
  if (Object.keys(secrets).length === 0) return { filterPluginSecretCiphertext: null, filterPluginSecretIv: null, filterPluginSecretAuthTag: null };
  const secret = encryptSecret(JSON.stringify(secrets));
  return {
    filterPluginSecretCiphertext: Uint8Array.from(secret.ciphertext),
    filterPluginSecretIv: Uint8Array.from(secret.iv),
    filterPluginSecretAuthTag: Uint8Array.from(secret.authTag),
  };
}

/** Splits a settings form's values into plain settings and secrets, by the form's field kinds. */
export function splitValues(form: SettingsForm | undefined, values: PluginValues): { settings: PluginValues; secrets: Record<string, string> } {
  const settings: PluginValues = {};
  const secrets: Record<string, string> = {};
  for (const field of form?.fields ?? []) {
    const value = values[field.key];
    if (value === undefined) continue;
    if (field.kind === "secret") secrets[field.key] = String(value);
    else if (field.kind === "boolean") settings[field.key] = value === true || value === "true";
    else settings[field.key] = String(value);
  }
  return { settings, secrets };
}

/**
 * What a plugin other than UniFi runs against. `mockGateway` is the mock gateway itself, from where
 * the pass set it up (the dev mock or a test), never unwrapped from the guarded client: the mock
 * filter's objects are on its own record, and the ownership guard has no way around it.
 */
export type OpenDeps = { client: UnifiClient; siteId: string; timezone: string; mockGateway?: MockUnifiClient | null };

/**
 * Starts the household's plugin when it isn't UniFi, through the adapter for its interface version:
 * the mock filter as version 2, a third-party plugin as whichever version it was built for.
 * UniFi and UniFi CyberSecure (null here) run as they always have, inside the sync pass.
 */
export async function openPlugin(household: PluginColumns, deps: OpenDeps): Promise<HostedPlugin | null> {
  const active = activePlugin(household);
  if (usesUnifi(household)) return null;
  if (household.filterPluginSource) {
    return startSandboxedPlugin({ source: household.filterPluginSource, settings: pluginSettings(household), secrets: pluginSecrets(household) });
  }
  if (active.id === MOCK_PLUGIN_ID) {
    const gateway = deps.mockGateway;
    if (!(gateway instanceof MockUnifiClient)) throw new Error("The mock filter runs only against the mock gateway.");
    return adapt(new MockContentFilterPlugin({ gateway, siteId: deps.siteId, timezone: deps.timezone }).v2());
  }
  if (active.id === NEXTDNS_PLUGIN_ID) {
    // Profiles this run didn't write (for its DNS endpoints, what it sees, and leaving) come from FamilyFi's record.
    const recorded = async () => (await import("./apply")).databaseStore(NEXTDNS_PLUGIN_ID).all();
    return adapt(new NextDnsContentFilterPlugin({ api: nextDnsApi(household), recorded }).v2());
  }
  throw new Error(`The content filter plugin ${active.id} isn't installed.`);
}

let simulatedNextDns: NextDnsSimulator | null = null;

/** The household's NextDNS account; outside `prod` (dev, test and the public demo) a simulated one, so nothing reaches the real service. */
function nextDnsApi(household: PluginColumns): NextDnsApi {
  if (familyfiMode() !== "prod") return (simulatedNextDns ??= new NextDnsSimulator());
  const apiKey = pluginSecrets(household).apiKey;
  if (!apiKey) throw new Error("NextDNS needs its API key in Settings › Gateway.");
  return fetchNextDnsApi(apiKey);
}
