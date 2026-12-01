-- Phones find a household's current routes at the lookup service when every route they hold fails.

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "lookupId" TEXT,
ADD COLUMN     "routeLookupEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE UNIQUE INDEX "Household_lookupId_key" ON "Household"("lookupId");
