-- Per-item lifts and asks (#598): a filter rule's items a child may ask for, one item lifted for one
-- group, and the item an ask is about.
ALTER TABLE "Rule" ADD COLUMN "askable" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Ask" ADD COLUMN "itemKey" TEXT;

CREATE TABLE "RuleItemLift" (
    "ruleId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "until" TIMESTAMPTZ(3),
    "kind" "RuleLiftKind" NOT NULL DEFAULT 'allow',
    "byAccountId" TEXT,
    "byName" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RuleItemLift_pkey" PRIMARY KEY ("ruleId","groupId","itemKey")
);
CREATE INDEX "RuleItemLift_until_idx" ON "RuleItemLift"("until");
ALTER TABLE "RuleItemLift" ADD CONSTRAINT "RuleItemLift_ruleId_groupId_fkey" FOREIGN KEY ("ruleId", "groupId") REFERENCES "RuleGroup"("ruleId", "groupId") ON DELETE CASCADE ON UPDATE CASCADE;
