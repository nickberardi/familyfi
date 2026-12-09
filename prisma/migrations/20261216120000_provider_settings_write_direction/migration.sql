-- Provider settings change write direction (issue 620, PR13): writers write "ProviderSetting" and keep
-- the old Household columns in step themselves (src/server/plugins/settings.ts). Such a transaction sets
-- familyfi.provider_settings_written, and the compatibility trigger stands aside in it, so copying the
-- columns can never overwrite a row written directly (another provider's, for one). A column write made
-- any other way is still copied, as before. No data changes.
CREATE OR REPLACE FUNCTION "familyfi_mirror_provider_settings"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('familyfi.provider_settings_written', true) = 'on' THEN
    RETURN NEW;
  END IF;
  PERFORM "familyfi_write_provider_settings"(NEW);
  RETURN NEW;
END $$;
