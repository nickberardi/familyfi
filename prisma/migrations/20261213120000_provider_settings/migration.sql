-- One row of provider settings per household and capability (issue 618, issue 606 part B). Every
-- household with UniFi configured gets familyfi.unifi for discovery, network blocking and health,
-- with the stored key copied byte for byte, still encrypted with the same FAMILYFI_ENCRYPTION_KEY.
-- Content filtering gets the household's plugin, its settings, secrets and tier override. The old
-- Household columns stay: their writers keep writing them, and the trigger below is the
-- compatibility setter that copies every write here in the same transaction. No gateway call.

-- CreateTable
CREATE TABLE "ProviderSetting" (
    "householdId" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "providerVersion" TEXT,
    "source" TEXT,
    "settings" JSONB NOT NULL,
    "secretCiphertext" BYTEA,
    "secretIv" BYTEA,
    "secretAuthTag" BYTEA,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProviderSetting_pkey" PRIMARY KEY ("householdId","capability")
);

-- AddForeignKey
ALTER TABLE "ProviderSetting" ADD CONSTRAINT "ProviderSetting_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Writes one household's rows from its columns.
CREATE FUNCTION "familyfi_write_provider_settings"(h "Household") RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  cap TEXT;
BEGIN
  -- UniFi is configured once it has a key or a site.
  IF h."unifiKeyCiphertext" IS NOT NULL OR h."unifiSiteId" IS NOT NULL THEN
    FOREACH cap IN ARRAY ARRAY['discovery', 'network_blocking', 'health'] LOOP
      INSERT INTO "ProviderSetting" ("householdId", "capability", "providerId", "settings", "secretCiphertext", "secretIv", "secretAuthTag", "updatedAt")
      VALUES (h."id", cap, 'familyfi.unifi',
        jsonb_build_object('mode', h."unifiMode", 'baseUrl', h."unifiBaseUrl", 'consoleId', h."unifiConsoleId", 'siteId', h."unifiSiteId",
          'siteName', h."unifiSiteName", 'tlsInsecure', h."unifiTlsInsecure", 'manageAllNetworks', h."unifiManageAllNetworks",
          'managedNetworkIds', to_jsonb(h."unifiManagedNetworkIds")),
        h."unifiKeyCiphertext", h."unifiKeyIv", h."unifiKeyAuthTag", CURRENT_TIMESTAMP)
      ON CONFLICT ("householdId", "capability") DO UPDATE SET
        "providerId" = EXCLUDED."providerId", "settings" = EXCLUDED."settings", "secretCiphertext" = EXCLUDED."secretCiphertext",
        "secretIv" = EXCLUDED."secretIv", "secretAuthTag" = EXCLUDED."secretAuthTag", "updatedAt" = EXCLUDED."updatedAt";
    END LOOP;
  ELSE
    DELETE FROM "ProviderSetting" WHERE "householdId" = h."id" AND "capability" IN ('discovery', 'network_blocking', 'health');
  END IF;
  -- Content filtering once UniFi is configured or anything about the filter is stored; with no row,
  -- readers use UniFi with nothing stored, as before plugins.
  IF h."unifiKeyCiphertext" IS NULL AND h."unifiSiteId" IS NULL AND h."filterPluginId" IS NULL AND h."filterPluginSource" IS NULL
    AND h."filterPluginSettings" IS NULL AND h."filterPluginSecretCiphertext" IS NULL AND h."contentFilterTier" IS NULL THEN
    DELETE FROM "ProviderSetting" WHERE "householdId" = h."id" AND "capability" = 'content_filtering';
    RETURN;
  END IF;
  INSERT INTO "ProviderSetting" ("householdId", "capability", "providerId", "providerVersion", "source", "settings", "secretCiphertext", "secretIv", "secretAuthTag", "updatedAt")
  VALUES (h."id", 'content_filtering', COALESCE(h."filterPluginId", 'familyfi.unifi'), h."filterPluginVersion", h."filterPluginSource",
    jsonb_build_object('values', COALESCE(h."filterPluginSettings", '{}'::jsonb), 'contentFilterTier', h."contentFilterTier"::TEXT),
    h."filterPluginSecretCiphertext", h."filterPluginSecretIv", h."filterPluginSecretAuthTag", CURRENT_TIMESTAMP)
  ON CONFLICT ("householdId", "capability") DO UPDATE SET
    "providerId" = EXCLUDED."providerId", "providerVersion" = EXCLUDED."providerVersion", "source" = EXCLUDED."source",
    "settings" = EXCLUDED."settings", "secretCiphertext" = EXCLUDED."secretCiphertext", "secretIv" = EXCLUDED."secretIv",
    "secretAuthTag" = EXCLUDED."secretAuthTag", "updatedAt" = EXCLUDED."updatedAt";
END $$;

-- The backfill, also callable by the migration test.
CREATE FUNCTION "familyfi_fill_provider_settings"() RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  h "Household";
BEGIN
  FOR h IN SELECT * FROM "Household" LOOP
    PERFORM "familyfi_write_provider_settings"(h);
  END LOOP;
END $$;

CREATE FUNCTION "familyfi_mirror_provider_settings"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "familyfi_write_provider_settings"(NEW);
  RETURN NEW;
END $$;

-- Only writes to the mirrored columns: sync's own status writes leave the rows alone.
CREATE TRIGGER "familyfi_mirror_provider_settings" AFTER INSERT OR UPDATE OF
  "unifiMode", "unifiBaseUrl", "unifiConsoleId", "unifiSiteId", "unifiSiteName", "unifiKeyCiphertext", "unifiKeyIv",
  "unifiKeyAuthTag", "unifiTlsInsecure", "unifiManageAllNetworks", "unifiManagedNetworkIds", "contentFilterTier",
  "filterPluginId", "filterPluginVersion", "filterPluginSource", "filterPluginSettings", "filterPluginSecretCiphertext",
  "filterPluginSecretIv", "filterPluginSecretAuthTag" ON "Household"
FOR EACH ROW EXECUTE FUNCTION "familyfi_mirror_provider_settings"();

SELECT "familyfi_fill_provider_settings"();
