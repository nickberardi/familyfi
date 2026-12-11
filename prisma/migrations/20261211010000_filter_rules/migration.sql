-- A filter rule asks the filter plugin for what its PluginValue rows say. Nothing here uses the
-- new value, so it can be added in the same migration.
ALTER TYPE "RuleKind" ADD VALUE 'filter';

-- One stored value for a plugin: a customer's selection on a rule, or the plugin's own.
CREATE TABLE "PluginValue" (
    "id" TEXT NOT NULL,
    "houseId" TEXT NOT NULL DEFAULT 'default',
    "plugin" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PluginValue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PluginValue_houseId_plugin_scope_key_key" ON "PluginValue"("houseId", "plugin", "scope", "key");

ALTER TABLE "PluginValue" ADD CONSTRAINT "PluginValue_houseId_fkey" FOREIGN KEY ("houseId") REFERENCES "Household"("id") ON DELETE CASCADE ON UPDATE CASCADE;
