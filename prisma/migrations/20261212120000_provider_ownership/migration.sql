-- One neutral record of what any provider created (issue 618, issue 606 part A). The new tables are
-- filled from RulePolicy, AppPolicy, FilterPluginObject and PolicyOperation, then triggers write
-- every later change to both, in the same transaction. Reads stay on the old tables until the
-- reads switch. Ids, keys, object ids and fingerprints are copied; no gateway object changes.

-- CreateTable
CREATE TABLE "ProviderObject" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "objectId" TEXT,
    "objectType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "desiredFingerprint" TEXT NOT NULL,
    "desiredRevision" INTEGER NOT NULL,
    "observedEnabled" BOOLEAN,
    "observedFingerprint" TEXT,
    "lastError" TEXT,
    "drift" JSONB,
    "driftSeenAt" TIMESTAMPTZ(3),
    "ruleId" TEXT,
    "groupId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProviderObject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderOperation" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "intent" "PolicyOperationIntent" NOT NULL,
    "providerObjectId" TEXT,
    "objectType" TEXT,
    "objectId" TEXT,
    "payloadFingerprint" TEXT,
    "payload" JSONB,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProviderOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProviderObject_ruleId_idx" ON "ProviderObject"("ruleId");

-- CreateIndex
CREATE INDEX "ProviderObject_groupId_idx" ON "ProviderObject"("groupId");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderObject_providerId_scope_key_key" ON "ProviderObject"("providerId", "scope", "key");

-- CreateIndex
CREATE INDEX "ProviderObject_providerId_objectId_idx" ON "ProviderObject"("providerId", "objectId");

-- CreateIndex
CREATE INDEX "ProviderOperation_objectId_idx" ON "ProviderOperation"("objectId");

-- CreateIndex
CREATE INDEX "ProviderOperation_providerId_scope_intent_status_idx" ON "ProviderOperation"("providerId", "scope", "intent", "status");

-- CreateIndex
CREATE INDEX "ProviderOperation_status_updatedAt_idx" ON "ProviderOperation"("status", "updatedAt");

-- AddForeignKey
ALTER TABLE "ProviderObject" ADD CONSTRAINT "ProviderObject_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "Rule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderObject" ADD CONSTRAINT "ProviderObject_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The UniFi scope: the console and site the object was written to.
CREATE FUNCTION "familyfi_unifi_scope"(identity TEXT, site TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$ SELECT identity || '|' || site $$;

-- RulePolicy: the key is plannedRuleKey(ruleId, windowKey, zoneId, groupKey).
CREATE FUNCTION "familyfi_mirror_rule_policy"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    "driftSeenAt" = EXCLUDED."driftSeenAt", "ruleId" = EXCLUDED."ruleId", "groupId" = EXCLUDED."groupId", "updatedAt" = EXCLUDED."updatedAt";
  RETURN NEW;
END $$;

-- AppPolicy: the key is plannedKey(ownerScope, groupId, zoneId). A group policy whose group was
-- deleted (groupId set null) is never planned again; its key names the row so two cannot collide.
-- AppPolicy has no unique key of its own, so a second row with a planned key already taken by
-- another row is recorded as a duplicate under its own id: a mirror never fails an old-table write.
CREATE FUNCTION "familyfi_mirror_app_policy"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  object_scope TEXT;
  object_key TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM "ProviderObject" WHERE "id" = OLD."id";
    RETURN OLD;
  END IF;
  object_scope := "familyfi_unifi_scope"(NEW."connectionIdentity", NEW."siteId");
  object_key := CASE
    WHEN NEW."ownerScope" = 'quarantine' THEN 'quarantine|' || NEW."zoneId"
    WHEN NEW."groupId" IS NULL THEN 'orphan:' || NEW."id"
    ELSE 'group:' || NEW."groupId" || '|' || NEW."zoneId"
  END;
  IF EXISTS (SELECT 1 FROM "ProviderObject" o WHERE o."providerId" = 'familyfi.unifi' AND o."scope" = object_scope
             AND o."key" = object_key AND o."id" <> NEW."id") THEN
    object_key := 'duplicate:' || NEW."id";
  END IF;
  INSERT INTO "ProviderObject" ("id", "providerId", "capability", "scope", "key", "objectId", "objectType", "payload",
    "desiredFingerprint", "desiredRevision", "observedEnabled", "observedFingerprint", "lastError", "drift", "driftSeenAt",
    "ruleId", "groupId", "createdAt", "updatedAt")
  VALUES (NEW."id", 'familyfi.unifi', 'network_blocking',
    object_scope, object_key, NEW."unifiPolicyId", 'firewall',
    jsonb_build_object('table', 'AppPolicy', 'ownerScope', NEW."ownerScope", 'zoneId', NEW."zoneId", 'ipVersion', NEW."ipVersion"),
    NEW."desiredFingerprint", NEW."desiredRevision", NEW."observedEnabled", NEW."observedFingerprint", NEW."lastError",
    NEW."gatewayDrift", NEW."driftSeenAt", NULL, NEW."groupId", NEW."createdAt", NEW."updatedAt")
  ON CONFLICT ("id") DO UPDATE SET
    "scope" = EXCLUDED."scope", "key" = EXCLUDED."key", "objectId" = EXCLUDED."objectId", "payload" = EXCLUDED."payload",
    "desiredFingerprint" = EXCLUDED."desiredFingerprint", "desiredRevision" = EXCLUDED."desiredRevision",
    "observedEnabled" = EXCLUDED."observedEnabled", "observedFingerprint" = EXCLUDED."observedFingerprint",
    "lastError" = EXCLUDED."lastError", "drift" = EXCLUDED."drift", "driftSeenAt" = EXCLUDED."driftSeenAt",
    "groupId" = EXCLUDED."groupId", "updatedAt" = EXCLUDED."updatedAt";
  RETURN NEW;
END $$;

-- FilterPluginObject: a plugin other than UniFi, keyed by its own planned key, with no scope of its
-- own. Its id is derived from the old primary key (plugin id and key).
CREATE FUNCTION "familyfi_filter_plugin_object_id"(plugin TEXT, object_key TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$ SELECT 'plugin:' || md5(plugin || chr(31) || object_key) $$;

CREATE FUNCTION "familyfi_mirror_filter_plugin_object"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (OLD."pluginId", OLD."key") IS DISTINCT FROM (NEW."pluginId", NEW."key") THEN
    DELETE FROM "ProviderObject" WHERE "id" = "familyfi_filter_plugin_object_id"(OLD."pluginId", OLD."key");
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  -- FilterPluginObject keeps no creation time: the first write's time stands for it.
  INSERT INTO "ProviderObject" ("id", "providerId", "capability", "scope", "key", "objectId", "objectType", "payload",
    "desiredFingerprint", "desiredRevision", "createdAt", "updatedAt")
  VALUES ("familyfi_filter_plugin_object_id"(NEW."pluginId", NEW."key"), NEW."pluginId", 'content_filtering', '', NEW."key",
    NEW."objectId", 'object', jsonb_build_object('table', 'FilterPluginObject'), NEW."fingerprint", 0, NEW."updatedAt", NEW."updatedAt")
  ON CONFLICT ("id") DO UPDATE SET "objectId" = EXCLUDED."objectId", "desiredFingerprint" = EXCLUDED."desiredFingerprint",
    "updatedAt" = EXCLUDED."updatedAt";
  RETURN NEW;
END $$;

-- PolicyOperation: every row, so applied creates stay creation evidence in the new log too.
CREATE FUNCTION "familyfi_mirror_policy_operation"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    "updatedAt" = EXCLUDED."updatedAt";
  RETURN NEW;
END $$;

CREATE TRIGGER "RulePolicy_mirror" AFTER INSERT OR UPDATE OR DELETE ON "RulePolicy"
  FOR EACH ROW EXECUTE FUNCTION "familyfi_mirror_rule_policy"();
CREATE TRIGGER "AppPolicy_mirror" AFTER INSERT OR UPDATE OR DELETE ON "AppPolicy"
  FOR EACH ROW EXECUTE FUNCTION "familyfi_mirror_app_policy"();
CREATE TRIGGER "FilterPluginObject_mirror" AFTER INSERT OR UPDATE OR DELETE ON "FilterPluginObject"
  FOR EACH ROW EXECUTE FUNCTION "familyfi_mirror_filter_plugin_object"();
CREATE TRIGGER "PolicyOperation_mirror" AFTER INSERT OR UPDATE OR DELETE ON "PolicyOperation"
  FOR EACH ROW EXECUTE FUNCTION "familyfi_mirror_policy_operation"();

-- Fills the new tables from the old ones: a no-op update fires each row's trigger. Run once here,
-- and by the migration test on a seeded database.
CREATE FUNCTION "familyfi_fill_provider_ownership"() RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "RulePolicy" SET "id" = "id";
  UPDATE "AppPolicy" SET "id" = "id";
  UPDATE "FilterPluginObject" SET "key" = "key";
  UPDATE "PolicyOperation" SET "id" = "id";
END $$;

SELECT "familyfi_fill_provider_ownership"();
