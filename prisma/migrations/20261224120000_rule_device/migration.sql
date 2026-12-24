-- CreateTable
CREATE TABLE "RuleDevice" (
    "ruleId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "kind" "RuleLiftKind" NOT NULL,
    "until" TIMESTAMPTZ(3) NOT NULL,
    "byAccountId" TEXT,
    "byName" TEXT,

    CONSTRAINT "RuleDevice_pkey" PRIMARY KEY ("ruleId","deviceId")
);

-- CreateIndex
CREATE INDEX "RuleDevice_deviceId_idx" ON "RuleDevice"("deviceId");

-- AddForeignKey
ALTER TABLE "RuleDevice" ADD CONSTRAINT "RuleDevice_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "Rule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuleDevice" ADD CONSTRAINT "RuleDevice_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;
