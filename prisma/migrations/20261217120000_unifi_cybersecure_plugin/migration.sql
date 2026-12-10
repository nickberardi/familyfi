-- UniFi CyberSecure becomes a content filtering plugin of its own (issue 620), and the tier goes: it was
-- never released. A household that stored the `full` tier, or whose filter rules pick a category only
-- CyberSecure has (anything but adult content and ads), gets familyfi.unifi-cybersecure, so its first
-- sync plans exactly what it did before and writes nothing; every other UniFi household keeps
-- familyfi.unifi. No gateway call.

-- The compatibility setter, without the tier.
CREATE OR REPLACE FUNCTION "familyfi_write_provider_settings"(h "Household") RETURNS VOID LANGUAGE plpgsql AS $$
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
    AND h."filterPluginSettings" IS NULL AND h."filterPluginSecretCiphertext" IS NULL THEN
    DELETE FROM "ProviderSetting" WHERE "householdId" = h."id" AND "capability" = 'content_filtering';
    RETURN;
  END IF;
  INSERT INTO "ProviderSetting" ("householdId", "capability", "providerId", "providerVersion", "source", "settings", "secretCiphertext", "secretIv", "secretAuthTag", "updatedAt")
  VALUES (h."id", 'content_filtering', COALESCE(h."filterPluginId", 'familyfi.unifi'), h."filterPluginVersion", h."filterPluginSource",
    jsonb_build_object('values', COALESCE(h."filterPluginSettings", '{}'::jsonb)),
    h."filterPluginSecretCiphertext", h."filterPluginSecretIv", h."filterPluginSecretAuthTag", CURRENT_TIMESTAMP)
  ON CONFLICT ("householdId", "capability") DO UPDATE SET
    "providerId" = EXCLUDED."providerId", "providerVersion" = EXCLUDED."providerVersion", "source" = EXCLUDED."source",
    "settings" = EXCLUDED."settings", "secretCiphertext" = EXCLUDED."secretCiphertext", "secretIv" = EXCLUDED."secretIv",
    "secretAuthTag" = EXCLUDED."secretAuthTag", "updatedAt" = EXCLUDED."updatedAt";
END $$;

-- One household's choice, from the tier it stored; also callable by the migration test.
CREATE FUNCTION "familyfi_choose_unifi_content_filter"(household TEXT, tier TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "ProviderSetting" WHERE "householdId" = household AND "capability" = 'content_filtering' AND "providerId" = 'familyfi.unifi') THEN
    RETURN;
  END IF;
  -- "Rule" has no household: one deployment serves one household.
  IF tier = 'full' OR EXISTS (
    SELECT 1 FROM "Rule", unnest("Rule"."picks") AS pick
    WHERE "Rule"."kind" = 'filter' AND pick ~ '^[A-Z][A-Z0-9_]*$' AND pick NOT IN ('FAMILY', 'ADVERTISEMENT')
  ) THEN
    -- Through the column, as every writer keeps it: the trigger copies it to the row.
    UPDATE "Household" SET "filterPluginId" = 'familyfi.unifi-cybersecure', "filterPluginVersion" = '1.0.0' WHERE "id" = household;
  END IF;
  UPDATE "ProviderSetting" SET "settings" = "settings" - 'contentFilterTier', "updatedAt" = CURRENT_TIMESTAMP
  WHERE "householdId" = household AND "capability" = 'content_filtering' AND "settings" ? 'contentFilterTier';
END $$;

-- The tier as content filtering's settings held it (what reads used), else as the column held it.
SELECT "familyfi_choose_unifi_content_filter"(h."id", COALESCE(ps."settings"->>'contentFilterTier', h."contentFilterTier"::TEXT))
FROM "Household" h LEFT JOIN "ProviderSetting" ps ON ps."householdId" = h."id" AND ps."capability" = 'content_filtering';

-- Any other provider's row loses the tier too.
UPDATE "ProviderSetting" SET "settings" = "settings" - 'contentFilterTier' WHERE "capability" = 'content_filtering' AND "settings" ? 'contentFilterTier';

-- The trigger no longer watches the tier.
DROP TRIGGER "familyfi_mirror_provider_settings" ON "Household";
CREATE TRIGGER "familyfi_mirror_provider_settings" AFTER INSERT OR UPDATE OF
  "unifiMode", "unifiBaseUrl", "unifiConsoleId", "unifiSiteId", "unifiSiteName", "unifiKeyCiphertext", "unifiKeyIv",
  "unifiKeyAuthTag", "unifiTlsInsecure", "unifiManageAllNetworks", "unifiManagedNetworkIds",
  "filterPluginId", "filterPluginVersion", "filterPluginSource", "filterPluginSettings", "filterPluginSecretCiphertext",
  "filterPluginSecretIv", "filterPluginSecretAuthTag" ON "Household"
FOR EACH ROW EXECUTE FUNCTION "familyfi_mirror_provider_settings"();

-- AlterTable
ALTER TABLE "Household" DROP COLUMN "contentFilterTier";

-- DropEnum
DROP TYPE "ContentFilterTier";
