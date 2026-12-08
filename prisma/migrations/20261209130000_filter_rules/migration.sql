-- Filter rules (v2): one rule kind for catalog picks and websites. The household's category, app
-- and website rules stay v1 rules, unchanged; they are deprecated for conversion and removal in 2.5.
ALTER TYPE "RuleKind" ADD VALUE 'filter';

ALTER TABLE "Rule" ADD COLUMN "picks" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Rule" ADD COLUMN "sitesDeny" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Rule" ADD COLUMN "sitesAllow" TEXT[] DEFAULT ARRAY[]::TEXT[];
