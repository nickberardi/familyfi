-- A category's websites to block are now a switch on its own domains, so one list holds both.
ALTER TABLE "UpstreamDomain" ADD COLUMN "blocked" BOOLEAN NOT NULL DEFAULT false;

-- A website listed to block that the category's domains don't have joins them as the household's own.
INSERT INTO "UpstreamDomain" ("id", "categoryId", "domain", "source", "blocked", "updatedAt")
SELECT gen_random_uuid()::text, "categoryId", "domain", 'user', true, CURRENT_TIMESTAMP
FROM "UpstreamBlockedWebsite"
WHERE "removedAt" IS NULL
ON CONFLICT ("categoryId", "domain") DO NOTHING;

-- One struck from the domains but still listed to block comes back, so it stays blocked.
UPDATE "UpstreamDomain" AS d
SET "blocked" = true, "removedAt" = NULL
FROM "UpstreamBlockedWebsite" AS w
WHERE w."categoryId" = d."categoryId" AND w."domain" = d."domain" AND w."removedAt" IS NULL;

-- A household from before the separate list has Peacock as a Video domain the gateway's category
-- misses; it starts blocked, as on a new install. One that removed it from the list keeps that.
UPDATE "UpstreamDomain" AS d
SET "blocked" = true
FROM "UpstreamCategory" AS c
WHERE c."id" = d."categoryId" AND c."slug" = 'video' AND c."source" = 'seed'
  AND d."domain" = 'peacocktv.com' AND d."source" = 'seed'
  AND NOT EXISTS (SELECT 1 FROM "UpstreamBlockedWebsite" AS w WHERE w."categoryId" = d."categoryId" AND w."domain" = d."domain");

DROP TABLE "UpstreamBlockedWebsite";
