/**
 * Provider settings (issue 618, issue 606 part B): one `ProviderSetting` row per capability, saying
 * which provider serves it and with what settings. Writers write here, through `writeUnifiConnection`
 * and `writeContentFiltering`, which keep the old `Household` columns in step in the same transaction
 * until the columns go (issue 620, PR15). The trigger from migration `20261213120000_provider_settings`
 * still copies a column write made any other way, but stands aside in a transaction these writers
 * marked, so it never overwrites what they wrote. New reads come here.
 * Secrets stay encrypted: this module never decrypts them.
 */

import type { ContentFilterTier, Household, Prisma, ProviderSetting } from "@prisma/client";
import { prisma } from "../db";
import { currentHouseholdId } from "../household-context";
import type { Capability } from "./interface";

type Bytes = NonNullable<ProviderSetting["secretCiphertext"]>;
type Db = Pick<Prisma.TransactionClient, "providerSetting">;
type WriteDb = Pick<Prisma.TransactionClient, "providerSetting" | "household" | "$queryRaw">;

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

/** The capabilities UniFi's connection serves. */
export const UNIFI_CONNECTION_CAPABILITIES = ["discovery", "network_blocking", "health"] as const satisfies readonly Capability[];

/**
 * Marks the transaction as writing provider settings: the compatibility trigger leaves the rows alone
 * while the old columns are kept in step. Lasts until the transaction ends.
 */
async function markWrite(db: WriteDb) {
  await db.$queryRaw`SELECT set_config('familyfi.provider_settings_written', 'on', true)`;
}

const EMPTY_CONNECTION: Omit<UnifiConnectionSettings, "key"> = {
  mode: null,
  baseUrl: null,
  consoleId: null,
  siteId: null,
  siteName: null,
  tlsInsecure: false,
  manageAllNetworks: false,
  managedNetworkIds: [],
};

/** With no row yet, what the old columns hold, the key as stored (still encrypted). */
async function connectionFromColumns(db: WriteDb, householdId: string): Promise<UnifiConnectionSettings> {
  const h = await db.household.findUniqueOrThrow({ where: { id: householdId } });
  return {
    ...EMPTY_CONNECTION,
    mode: h.unifiMode,
    baseUrl: h.unifiBaseUrl,
    consoleId: h.unifiConsoleId,
    siteId: h.unifiSiteId,
    siteName: h.unifiSiteName,
    tlsInsecure: h.unifiTlsInsecure,
    manageAllNetworks: h.unifiManageAllNetworks,
    managedNetworkIds: h.unifiManagedNetworkIds,
    key: h.unifiKeyCiphertext && h.unifiKeyIv && h.unifiKeyAuthTag ? { ciphertext: h.unifiKeyCiphertext, iv: h.unifiKeyIv, authTag: h.unifiKeyAuthTag } : null,
  };
}

/** A UniFi connection to write: the fields given replace the stored ones. */
export type UnifiConnectionWrite = Partial<Omit<UnifiConnectionSettings, "key">> & {
  /** A newly encrypted key and its last four characters; never a stored key decrypted. */
  key?: { ciphertext: Bytes; iv: Bytes; authTag: Bytes; lastFour: string };
};

/**
 * Writes the UniFi connection to the settings of each capability UniFi serves (one another provider
 * serves is left alone), then keeps the old columns in step, with `extra` on the same household
 * write. Call it inside a transaction.
 */
export async function writeUnifiConnection(db: WriteDb, write: UnifiConnectionWrite, extra: Prisma.HouseholdUpdateInput = {}, householdId = currentHouseholdId()) {
  await markWrite(db);
  const current = (await unifiConnectionSettings(householdId, db)) ?? (await connectionFromColumns(db, householdId));
  const { key, ...given } = write;
  const { key: storedKey, ...stored } = current;
  const next = { ...stored } as Omit<UnifiConnectionSettings, "key">;
  for (const [field, value] of Object.entries(given)) if (value !== undefined) Object.assign(next, { [field]: value });
  const secret = key ?? storedKey;
  const row = {
    providerId: UNIFI_PROVIDER_ID,
    settings: next,
    secretCiphertext: secret?.ciphertext ?? null,
    secretIv: secret?.iv ?? null,
    secretAuthTag: secret?.authTag ?? null,
  };
  for (const capability of UNIFI_CONNECTION_CAPABILITIES) {
    const existing = await settingsFor(capability, householdId, db);
    if (existing && existing.providerId !== UNIFI_PROVIDER_ID) continue;
    await db.providerSetting.upsert({ where: { householdId_capability: { householdId, capability } }, create: { householdId, capability, ...row }, update: row });
  }
  // With UniFi configured, content filtering has a row too: UniFi's unless a plugin was chosen.
  if (!(await settingsFor("content_filtering", householdId, db))) {
    const { contentFilterTier } = await db.household.findUniqueOrThrow({ where: { id: householdId }, select: { contentFilterTier: true } });
    await db.providerSetting.create({ data: { householdId, capability: "content_filtering", providerId: UNIFI_PROVIDER_ID, settings: { values: {}, contentFilterTier } } });
  }
  await db.household.update({
    where: { id: householdId },
    data: {
      ...extra,
      unifiMode: next.mode,
      unifiBaseUrl: next.baseUrl,
      unifiConsoleId: next.consoleId,
      unifiSiteId: next.siteId,
      unifiSiteName: next.siteName,
      unifiTlsInsecure: next.tlsInsecure,
      unifiManageAllNetworks: next.manageAllNetworks,
      unifiManagedNetworkIds: next.managedNetworkIds,
      ...(key ? { unifiKeyCiphertext: key.ciphertext, unifiKeyIv: key.iv, unifiKeyAuthTag: key.authTag, unifiKeyLastFour: key.lastFour } : {}),
    },
  });
}

/** The content filter to write: its provider, version, code, settings and secret (already encrypted). */
export type ContentFilteringWrite = {
  providerId: string;
  providerVersion: string | null;
  source: string | null;
  values: Prisma.InputJsonValue;
  secret: { ciphertext: Bytes; iv: Bytes; authTag: Bytes } | null;
};

/** Writes the content filter's settings, keeping the tier override, then keeps the old columns in step. Call it inside a transaction. */
export async function writeContentFiltering(db: WriteDb, write: ContentFilteringWrite, householdId = currentHouseholdId()) {
  await markWrite(db);
  const { contentFilterTier } = await contentFilteringSettings(householdId, db);
  const row = {
    providerId: write.providerId,
    providerVersion: write.providerVersion,
    source: write.source,
    settings: { values: write.values, contentFilterTier },
    secretCiphertext: write.secret?.ciphertext ?? null,
    secretIv: write.secret?.iv ?? null,
    secretAuthTag: write.secret?.authTag ?? null,
  };
  await db.providerSetting.upsert({
    where: { householdId_capability: { householdId, capability: "content_filtering" } },
    create: { householdId, capability: "content_filtering", ...row },
    update: row,
  });
  await db.household.update({
    where: { id: householdId },
    data: {
      filterPluginId: write.providerId === UNIFI_PROVIDER_ID ? null : write.providerId,
      filterPluginVersion: write.providerVersion,
      filterPluginSource: write.source,
      filterPluginSettings: write.values,
      filterPluginSecretCiphertext: row.secretCiphertext,
      filterPluginSecretIv: row.secretIv,
      filterPluginSecretAuthTag: row.secretAuthTag,
    },
  });
}
