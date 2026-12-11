-- Category, app and website rules become filter rules that the UniFi plugin owns. What each rule
-- blocks moves into its PluginValue selections, and the record of each UniFi policy it has moves
-- into the plugin's own rows with the same policy id, so the gateway is not written to.
-- scripts/rules-out-of-plugin.sql is the way back.

-- The rules that move: a household's own category, app and website rules. Never a built-in rule
-- (Lock DNS and Block countries are website rules in name only) or a group's pause rule.
CREATE TEMPORARY TABLE "_content_rule" AS
SELECT "id", "kind"::text AS "kind", "targetIds", "domains"
FROM "Rule"
WHERE "kind" IN ('category', 'app', 'domain')
  AND "id" NOT IN ('dns', 'countries', 'quarantine')
  AND "systemGroupId" IS NULL;

-- One selection per category, per app, and one for a website rule's list.
INSERT INTO "PluginValue" ("id", "houseId", "plugin", "scope", "key", "value", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'default', 'unifi', 'rule:' || r."id",
       CASE r."kind" WHEN 'category' THEN 'DPI_CATEGORY_' ELSE 'DPI_APP_' END || t."id", 'true'::jsonb, now(), now()
FROM "_content_rule" r, unnest(r."targetIds") AS t("id")
WHERE r."kind" IN ('category', 'app')
ON CONFLICT ("houseId", "plugin", "scope", "key") DO NOTHING;

INSERT INTO "PluginValue" ("id", "houseId", "plugin", "scope", "key", "value", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'default', 'unifi', 'rule:' || r."id", 'BLOCKED_WEBSITES', to_jsonb(r."domains"), now(), now()
FROM "_content_rule" r
WHERE r."kind" = 'domain' AND cardinality(r."domains") > 0;

-- Each policy record, under the plugin's scope for its console and site.
INSERT INTO "PluginValue" ("id", "houseId", "plugin", "scope", "key", "value", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'default', 'unifi', p."connectionIdentity" || ':' || p."siteId",
       'policy:rule:' || p."ruleId" || ':' || p."windowKey" || '|' || p."zoneId",
       jsonb_build_object(
         'ruleId', p."ruleId",
         'externalId', p."unifiPolicyId",
         'fingerprint', p."desiredFingerprint",
         'observed', p."observedFingerprint",
         'error', p."lastError",
         'drift', p."gatewayDrift",
         'driftSeenAt', to_char(p."driftSeenAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
       ),
       now(), now()
FROM "RulePolicy" p
JOIN "_content_rule" r ON r."id" = p."ruleId";

-- The plugin's record is now the evidence that FamilyFi made these policies.
DELETE FROM "PolicyOperation" o
USING "RulePolicy" p
JOIN "_content_rule" r ON r."id" = p."ruleId"
WHERE o."intent" = 'create' AND o."status" = 'applied' AND o."unifiPolicyId" = p."unifiPolicyId";

DELETE FROM "RulePolicy" WHERE "ruleId" IN (SELECT "id" FROM "_content_rule");

UPDATE "Rule" SET "kind" = 'filter' WHERE "id" IN (SELECT "id" FROM "_content_rule");

DROP TABLE "_content_rule";

-- columns
ALTER TABLE "Rule" DROP COLUMN "targetIds", DROP COLUMN "domains";
