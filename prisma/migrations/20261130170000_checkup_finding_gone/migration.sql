-- When a checkup stopped finding a dismissed finding, which is kept so its dismissal still holds if
-- it comes back about the same thing; null while it is found.
ALTER TABLE "CheckupFinding" ADD COLUMN "goneAt" TIMESTAMPTZ(3);
