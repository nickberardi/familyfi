-- A child's phone (FamilyFi Me) reports what it applied of its Screen Time routine; FamilyFi keeps
-- what it last sent the phone and when, to see whether the phone has caught up.
ALTER TABLE "PairedDevice" ADD COLUMN "routineReport" JSONB,
ADD COLUMN "routineSent" JSONB,
ADD COLUMN "routineSentAt" TIMESTAMPTZ(3);
