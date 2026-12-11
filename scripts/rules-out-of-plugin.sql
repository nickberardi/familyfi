-- The way back from the migration rules_into_filter_plugin. Run it before deploying a release from
-- before that migration:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/rules-out-of-plugin.sql
--
-- It puts each filter rule's categories, apps or websites back on the rule, and its UniFi policy
-- records back in RulePolicy with the same policy ids. A rule that mixes kinds can't go back as it
-- is. The script stops and names those rules, unless it is run after
-- `SET familyfi.force = 'on';` in the same session, which keeps each one's first kind and drops
-- the rest of what it blocks.

BEGIN;

ALTER TABLE "Rule"
  ADD COLUMN "targetIds" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "domains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- What each filter rule blocks, and the one old kind it goes back to.
CREATE TEMPORARY TABLE "_back" AS
SELECT r."id",
       count(*) FILTER (WHERE v."key" LIKE 'DPI\_CATEGORY\_%' AND v."value" = 'true'::jsonb) AS "categories",
       count(*) FILTER (WHERE v."key" LIKE 'DPI\_APP\_%' AND v."value" = 'true'::jsonb) AS "apps",
       count(*) FILTER (WHERE v."key" = 'BLOCKED_WEBSITES' AND jsonb_array_length(v."value") > 0) AS "websites",
       count(*) FILTER (WHERE v."key" IN ('FAMILY', 'SAFE_SEARCH') AND v."value" = 'true'::jsonb) AS "content"
FROM "Rule" r
JOIN "PluginValue" v ON v."plugin" = 'unifi' AND v."scope" = 'rule:' || r."id"
WHERE r."kind" = 'filter'
GROUP BY r."id";

-- A rule with only Basic filtering or Safe Search was a filter rule before, and stays one.
DELETE FROM "_back" WHERE "categories" + "apps" + "websites" = 0;

DO $$
DECLARE
  mixed text;
BEGIN
  SELECT string_agg("id", ', ') INTO mixed
  FROM "_back"
  WHERE ("categories" > 0)::int + ("apps" > 0)::int + ("websites" > 0)::int + ("content" > 0)::int > 1;
  IF mixed IS NOT NULL AND coalesce(current_setting('familyfi.force', true), '') <> 'on' THEN
    RAISE EXCEPTION 'These rules mix kinds and can''t go back as they are: %', mixed;
  END IF;
END $$;

ALTER TABLE "_back" ADD COLUMN "kind" TEXT;
UPDATE "_back" SET "kind" = CASE WHEN "categories" > 0 THEN 'category' WHEN "apps" > 0 THEN 'app' ELSE 'domain' END;

UPDATE "Rule" r
SET "kind" = b."kind"::"RuleKind",
    "targetIds" = coalesce((
      SELECT array_agg(substring(v."key" FROM '[0-9]+$')::int ORDER BY substring(v."key" FROM '[0-9]+$')::int)
      FROM "PluginValue" v
      WHERE v."plugin" = 'unifi' AND v."scope" = 'rule:' || r."id" AND v."value" = 'true'::jsonb
        AND v."key" LIKE CASE b."kind" WHEN 'category' THEN 'DPI\_CATEGORY\_%' WHEN 'app' THEN 'DPI\_APP\_%' ELSE '' END
    ), ARRAY[]::INTEGER[]),
    "domains" = coalesce((
      SELECT array_agg(d ORDER BY d)
      FROM "PluginValue" v, jsonb_array_elements_text(v."value") AS d
      WHERE b."kind" = 'domain' AND v."plugin" = 'unifi' AND v."scope" = 'rule:' || r."id" AND v."key" = 'BLOCKED_WEBSITES'
    ), ARRAY[]::TEXT[])
FROM "_back" b
WHERE b."id" = r."id";

-- The policy records go back. A key is "policy:rule:<rule id>:<window>|<zone>", and a scope is
-- "<console>:<site>". A forced rule's policies of its other kinds are left for the old release's
-- sync to remove: their creation record below says they are FamilyFi's.
CREATE TEMPORARY TABLE "_policy" AS
SELECT v."id" AS "valueId",
       b."id" AS "ruleId",
       b."kind",
       substring(v."key" FROM length('policy:rule:' || b."id" || ':') + 1 FOR
                 length(v."key") - length('policy:rule:' || b."id" || ':') - length(substring(v."key" FROM '\|[^|]*$'))) AS "windowKey",
       substring(v."key" FROM '\|([^|]*)$') AS "zoneId",
       substring(v."scope" FROM '^(.*):[^:]*$') AS "connectionIdentity",
       substring(v."scope" FROM ':([^:]*)$') AS "siteId",
       v."value"
FROM "PluginValue" v
JOIN "_back" b ON v."key" LIKE 'policy:rule:' || replace(replace(b."id", '\', '\\'), '_', '\_') || ':%'
WHERE v."plugin" = 'unifi';

INSERT INTO "PolicyOperation" ("id", "intent", "connectionIdentity", "siteId", "unifiPolicyId", "status", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'create', "connectionIdentity", "siteId", "value"->>'externalId', 'applied', now(), now()
FROM "_policy"
WHERE "value"->>'externalId' IS NOT NULL;

INSERT INTO "RulePolicy" ("id", "ruleId", "windowKey", "connectionIdentity", "siteId", "unifiPolicyId", "zoneId", "desiredFingerprint",
                          "desiredRevision", "observedFingerprint", "lastError", "gatewayDrift", "driftSeenAt", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "ruleId", "windowKey", "connectionIdentity", "siteId", "value"->>'externalId', "zoneId", "value"->>'fingerprint',
       0, "value"->>'observed', "value"->>'error', nullif("value"->'drift', 'null'::jsonb), ("value"->>'driftSeenAt')::timestamptz, now(), now()
FROM "_policy"
WHERE "windowKey" NOT LIKE '%+apps' AND ("kind" = 'category' OR "windowKey" NOT LIKE '%+websites');

DELETE FROM "PluginValue" WHERE "id" IN (SELECT "valueId" FROM "_policy");
DELETE FROM "PluginValue" v USING "_back" b WHERE v."plugin" = 'unifi' AND v."scope" = 'rule:' || b."id";

DROP TABLE "_policy";
DROP TABLE "_back";

-- The migration is no longer applied, so a later release runs it again.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261211020000_rules_into_filter_plugin';

COMMIT;
