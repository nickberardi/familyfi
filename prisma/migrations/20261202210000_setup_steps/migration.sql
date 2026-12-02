-- Setup's steps the household has finished, by id, each "done" or "skipped".
ALTER TABLE "Household" ADD COLUMN "setupSteps" JSONB NOT NULL DEFAULT '{}';
