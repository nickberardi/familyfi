-- The content filtering plugin a household chose in Settings. Null is UniFi Network, so a
-- household that never switches keeps null and nothing else changes. A switch renames the
-- household's PluginValue rows to the new plugin in the same transaction (src/server/plugins/filter/active.ts).
ALTER TABLE "Household" ADD COLUMN "contentFilterPlugin" TEXT;
