/**
 * Provider settings (issue 618, issue 606 part B): one `ProviderSetting` row per capability, saying
 * which provider serves it and with what settings. The old `Household` columns are still written by
 * their writers; the database trigger in migration `20261213120000_provider_settings` is the
 * compatibility setter that copies each write here in the same transaction. New reads come here.
 * Secrets stay encrypted: this module never decrypts them.
 */

import type { ContentFilterTier, Household, Prisma, ProviderSetting } from "@prisma/client";
import { prisma } from "../db";
import { currentHouseholdId } from "../household-context";
import type { Capability } from "./interface";

type Bytes = NonNullable<ProviderSetting["secretCiphertext"]>;
type Db = Pick<Prisma.TransactionClient, "providerSetting">;

/** The stored settings for a capability, or null when no provider serves it. */
export function settingsFor(capability: Capability, householdId = currentHouseholdId(), db: Db = prisma()): Promise<ProviderSetting | null> {
  return db.providerSetting.findUnique({ where: { householdId_capability: { householdId, capability } } });
}

/** The provider serving a capability, or null when none is configured. */
export async function providerFor(capability: Capability, householdId = currentHouseholdId(), db: Db = prisma()): Promise<string | null> {
  return (await settingsFor(capability, householdId, db))?.providerId ?? null;
}

/** The UniFi connection, as `network_blocking`'s settings hold it. */
export type UnifiConnectionSettings = {
  mode: string | null;
  baseUrl: string | null;
  consoleId: string | null;
  siteId: string | null;
  siteName: string | null;
  tlsInsecure: boolean;
  manageAllNetworks: boolean;
  managedNetworkIds: string[];
  /** The API key, still encrypted with FAMILYFI_ENCRYPTION_KEY. */
  key: { ciphertext: Bytes; iv: Bytes; authTag: Bytes } | null;
};

/** The household's UniFi connection, or null when UniFi isn't configured. */
export async function unifiConnectionSettings(householdId = currentHouseholdId(), db: Db = prisma()): Promise<UnifiConnectionSettings | null> {
  const row = await settingsFor("network_blocking", householdId, db);
  if (!row) return null;
  const settings = (row.settings ?? {}) as Partial<UnifiConnectionSettings>;
  return {
    mode: settings.mode ?? null,
    baseUrl: settings.baseUrl ?? null,
    consoleId: settings.consoleId ?? null,
    siteId: settings.siteId ?? null,
    siteName: settings.siteName ?? null,
    tlsInsecure: settings.tlsInsecure ?? false,
    manageAllNetworks: settings.manageAllNetworks ?? false,
    managedNetworkIds: settings.managedNetworkIds ?? [],
    key: row.secretCiphertext && row.secretIv && row.secretAuthTag ? { ciphertext: row.secretCiphertext, iv: row.secretIv, authTag: row.secretAuthTag } : null,
  };
}

/** The content filter plugin, in the shape `filters/registry.ts` reads. */
export type ContentFilteringSettings = Pick<
  Household,
  | "filterPluginId"
  | "filterPluginVersion"
  | "filterPluginSource"
  | "filterPluginSettings"
  | "filterPluginSecretCiphertext"
  | "filterPluginSecretIv"
  | "filterPluginSecretAuthTag"
  | "contentFilterTier"
>;

const UNIFI_PROVIDER_ID = "familyfi.unifi";

/** The household's content filter: UniFi with nothing stored when no row exists yet. */
export async function contentFilteringSettings(householdId = currentHouseholdId(), db: Db = prisma()): Promise<ContentFilteringSettings> {
  const row = await settingsFor("content_filtering", householdId, db);
  const settings = (row?.settings ?? {}) as { values?: Prisma.JsonValue; contentFilterTier?: ContentFilterTier | null };
  return {
    filterPluginId: row && row.providerId !== UNIFI_PROVIDER_ID ? row.providerId : null,
    filterPluginVersion: row?.providerVersion ?? null,
    filterPluginSource: row?.source ?? null,
    filterPluginSettings: settings.values ?? null,
    filterPluginSecretCiphertext: row?.secretCiphertext ?? null,
    filterPluginSecretIv: row?.secretIv ?? null,
    filterPluginSecretAuthTag: row?.secretAuthTag ?? null,
    contentFilterTier: settings.contentFilterTier ?? null,
  };
}
