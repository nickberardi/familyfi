-- A household that was running before Setup existed has already put its devices in groups, and the ones
-- still Unassigned when it updates are mostly guests'. Setup's devices step can't be skipped, so it
-- would otherwise open on Setup until every last one is assigned. Its other steps still show once.
UPDATE "Household"
SET "setupSteps" = '{"devices": "done"}'::jsonb || "setupSteps"
WHERE NOT ("setupSteps" ? 'devices')
  AND EXISTS (SELECT 1 FROM "Device" WHERE "assignment" = 'assigned');
