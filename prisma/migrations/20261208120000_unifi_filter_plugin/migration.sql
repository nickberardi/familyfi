-- UniFi enforcement runs through the UniFi content filter plugin. A rule policy is one object per
-- rule per group (`groupKey`), and is a firewall or a content-filter policy (`objectKind`). Rows from
-- before keep `groupKey` '' and are replaced by the next sync, create first, then delete.
CREATE TYPE "PolicyObjectKind" AS ENUM ('firewall', 'content');
CREATE TYPE "ContentFilterTier" AS ENUM ('unavailable', 'free', 'full');

ALTER TABLE "Household" ADD COLUMN "contentFilterTier" "ContentFilterTier";
ALTER TABLE "PolicyOperation" ADD COLUMN "objectKind" "PolicyObjectKind";
ALTER TABLE "RulePolicy" ADD COLUMN "groupKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "RulePolicy" ADD COLUMN "objectKind" "PolicyObjectKind" NOT NULL DEFAULT 'firewall';

DROP INDEX "RulePolicy_ruleId_windowKey_connectionIdentity_siteId_zoneI_key";
CREATE UNIQUE INDEX "RulePolicy_ruleId_windowKey_connectionIdentity_siteId_zoneI_key" ON "RulePolicy"("ruleId", "windowKey", "connectionIdentity", "siteId", "zoneId", "groupKey");
