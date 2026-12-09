-- Sync reads ownership from ProviderObject now (issue 618, PR6 of issue 620), so every AppPolicy
-- mirror carries its real key: plannedKey(ownerScope, groupId, zoneId), which for a group policy
-- whose group was deleted is 'group:null|<zone>'. A row whose real key another row holds is still
-- recorded as 'duplicate:<id>' (the unique key allows one holder), but it keeps its real key in
-- payload.plannedKey and takes the key itself as soon as the holder lets go of it. Nothing on the
-- gateway changes: ids, object ids and fingerprints are untouched.

CREATE FUNCTION "familyfi_app_policy_key"(owner_scope TEXT, group_id TEXT, zone_id TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN owner_scope = 'quarantine' THEN 'quarantine|' || zone_id
              ELSE 'group:' || COALESCE(group_id, 'null') || '|' || zone_id END
$$;

-- Gives a freed real key to the oldest duplicate waiting for it.
CREATE FUNCTION "familyfi_promote_app_policy_duplicate"(object_scope TEXT, real_key TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ProviderObject" o WHERE o."providerId" = 'familyfi.unifi' AND o."scope" = object_scope AND o."key" = real_key) THEN
    RETURN;
  END IF;
  UPDATE "ProviderObject" SET "key" = real_key
  WHERE "id" = (
    SELECT o."id" FROM "ProviderObject" o
    WHERE o."providerId" = 'familyfi.unifi' AND o."scope" = object_scope AND o."key" LIKE 'duplicate:%'
      AND o."payload"->>'plannedKey' = real_key
    ORDER BY o."createdAt", o."id" LIMIT 1
  );
END $$;

CREATE OR REPLACE FUNCTION "familyfi_mirror_app_policy"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  object_scope TEXT;
  real_key TEXT;
  object_key TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM "ProviderObject" WHERE "id" = OLD."id";
    PERFORM "familyfi_promote_app_policy_duplicate"("familyfi_unifi_scope"(OLD."connectionIdentity", OLD."siteId"),
      "familyfi_app_policy_key"(OLD."ownerScope"::TEXT, OLD."groupId", OLD."zoneId"));
    RETURN OLD;
  END IF;
  object_scope := "familyfi_unifi_scope"(NEW."connectionIdentity", NEW."siteId");
  real_key := "familyfi_app_policy_key"(NEW."ownerScope"::TEXT, NEW."groupId", NEW."zoneId");
  object_key := real_key;
  IF EXISTS (SELECT 1 FROM "ProviderObject" o WHERE o."providerId" = 'familyfi.unifi' AND o."scope" = object_scope
             AND o."key" = object_key AND o."id" <> NEW."id") THEN
    object_key := 'duplicate:' || NEW."id";
  END IF;
  INSERT INTO "ProviderObject" ("id", "providerId", "capability", "scope", "key", "objectId", "objectType", "payload",
    "desiredFingerprint", "desiredRevision", "observedEnabled", "observedFingerprint", "lastError", "drift", "driftSeenAt",
    "ruleId", "groupId", "createdAt", "updatedAt")
  VALUES (NEW."id", 'familyfi.unifi', 'network_blocking',
    object_scope, object_key, NEW."unifiPolicyId", 'firewall',
    jsonb_build_object('table', 'AppPolicy', 'ownerScope', NEW."ownerScope", 'zoneId', NEW."zoneId", 'ipVersion', NEW."ipVersion", 'plannedKey', real_key),
    NEW."desiredFingerprint", NEW."desiredRevision", NEW."observedEnabled", NEW."observedFingerprint", NEW."lastError",
    NEW."gatewayDrift", NEW."driftSeenAt", NULL, NEW."groupId", NEW."createdAt", NEW."updatedAt")
  ON CONFLICT ("id") DO UPDATE SET
    "scope" = EXCLUDED."scope", "key" = EXCLUDED."key", "objectId" = EXCLUDED."objectId", "payload" = EXCLUDED."payload",
    "desiredFingerprint" = EXCLUDED."desiredFingerprint", "desiredRevision" = EXCLUDED."desiredRevision",
    "observedEnabled" = EXCLUDED."observedEnabled", "observedFingerprint" = EXCLUDED."observedFingerprint",
    "lastError" = EXCLUDED."lastError", "drift" = EXCLUDED."drift", "driftSeenAt" = EXCLUDED."driftSeenAt",
    "groupId" = EXCLUDED."groupId", "createdAt" = EXCLUDED."createdAt", "updatedAt" = EXCLUDED."updatedAt";
  -- A row that moved (its group deleted, its console or site changed) frees the key it held.
  IF TG_OP = 'UPDATE' THEN
    PERFORM "familyfi_promote_app_policy_duplicate"("familyfi_unifi_scope"(OLD."connectionIdentity", OLD."siteId"),
      "familyfi_app_policy_key"(OLD."ownerScope"::TEXT, OLD."groupId", OLD."zoneId"));
  END IF;
  RETURN NEW;
END $$;

-- Reads order records and match lost creates by creation time, so every mirror now carries a
-- changed createdAt too (only a repair or a test ever changes one).
CREATE OR REPLACE FUNCTION "familyfi_mirror_rule_policy"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM "ProviderObject" WHERE "id" = OLD."id";
    RETURN OLD;
  END IF;
  INSERT INTO "ProviderObject" ("id", "providerId", "capability", "scope", "key", "objectId", "objectType", "payload",
    "desiredFingerprint", "desiredRevision", "observedEnabled", "observedFingerprint", "lastError", "drift", "driftSeenAt",
    "ruleId", "groupId", "createdAt", "updatedAt")
  VALUES (NEW."id", 'familyfi.unifi',
    CASE NEW."objectKind" WHEN 'content' THEN 'content_filtering' ELSE 'network_blocking' END,
    "familyfi_unifi_scope"(NEW."connectionIdentity", NEW."siteId"),
    'rule:' || NEW."ruleId" || ':' || NEW."windowKey" || '|' || NEW."zoneId" || '|' || NEW."groupKey",
    NEW."unifiPolicyId", NEW."objectKind"::TEXT,
    jsonb_build_object('table', 'RulePolicy', 'zoneId', NEW."zoneId", 'ipVersion', NEW."ipVersion", 'windowKey', NEW."windowKey", 'groupKey', NEW."groupKey"),
    NEW."desiredFingerprint", NEW."desiredRevision", NEW."observedEnabled", NEW."observedFingerprint", NEW."lastError",
    NEW."gatewayDrift", NEW."driftSeenAt", NEW."ruleId", (SELECT g."id" FROM "Group" g WHERE g."id" = NEW."groupKey"),
    NEW."createdAt", NEW."updatedAt")
  ON CONFLICT ("id") DO UPDATE SET
    "capability" = EXCLUDED."capability", "scope" = EXCLUDED."scope", "key" = EXCLUDED."key", "objectId" = EXCLUDED."objectId",
    "objectType" = EXCLUDED."objectType", "payload" = EXCLUDED."payload", "desiredFingerprint" = EXCLUDED."desiredFingerprint",
    "desiredRevision" = EXCLUDED."desiredRevision", "observedEnabled" = EXCLUDED."observedEnabled",
    "observedFingerprint" = EXCLUDED."observedFingerprint", "lastError" = EXCLUDED."lastError", "drift" = EXCLUDED."drift",
    "driftSeenAt" = EXCLUDED."driftSeenAt", "ruleId" = EXCLUDED."ruleId", "groupId" = EXCLUDED."groupId", "createdAt" = EXCLUDED."createdAt", "updatedAt" = EXCLUDED."updatedAt";
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "familyfi_mirror_policy_operation"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM "ProviderOperation" WHERE "id" = OLD."id";
    RETURN OLD;
  END IF;
  INSERT INTO "ProviderOperation" ("id", "providerId", "capability", "scope", "intent", "providerObjectId", "objectType",
    "objectId", "payloadFingerprint", "payload", "status", "createdAt", "updatedAt")
  VALUES (NEW."id", 'familyfi.unifi',
    CASE NEW."objectKind" WHEN 'content' THEN 'content_filtering' ELSE 'network_blocking' END,
    "familyfi_unifi_scope"(NEW."connectionIdentity", NEW."siteId"), NEW."intent", NEW."appPolicyId", NEW."objectKind"::TEXT,
    NEW."unifiPolicyId", NEW."payloadFingerprint", NEW."payload", NEW."status", NEW."createdAt", NEW."updatedAt")
  ON CONFLICT ("id") DO UPDATE SET
    "capability" = EXCLUDED."capability", "scope" = EXCLUDED."scope", "intent" = EXCLUDED."intent",
    "providerObjectId" = EXCLUDED."providerObjectId", "objectType" = EXCLUDED."objectType", "objectId" = EXCLUDED."objectId",
    "payloadFingerprint" = EXCLUDED."payloadFingerprint", "payload" = EXCLUDED."payload", "status" = EXCLUDED."status",
    "createdAt" = EXCLUDED."createdAt", "updatedAt" = EXCLUDED."updatedAt";
  RETURN NEW;
END $$;

-- Re-keys every AppPolicy mirror, oldest first, so the oldest row of a real key holds it.
CREATE FUNCTION "familyfi_rekey_app_policies"() RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  row_id TEXT;
BEGIN
  UPDATE "ProviderObject" SET "key" = 'rekey:' || "id" WHERE "payload"->>'table' = 'AppPolicy';
  FOR row_id IN SELECT "id" FROM "AppPolicy" ORDER BY "createdAt", "id" LOOP
    UPDATE "AppPolicy" SET "id" = "id" WHERE "id" = row_id;
  END LOOP;
END $$;

SELECT "familyfi_rekey_app_policies"();
