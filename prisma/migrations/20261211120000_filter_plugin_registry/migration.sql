-- Open to other plugins (#597): the household's active content filter plugin, its settings and its
-- encrypted credentials, and what a plugin other than UniFi created. No value means UniFi, as before.
ALTER TABLE "Household" ADD COLUMN "filterPluginId" TEXT,
ADD COLUMN "filterPluginVersion" TEXT,
ADD COLUMN "filterPluginSource" TEXT,
ADD COLUMN "filterPluginSettings" JSONB,
ADD COLUMN "filterPluginSecretCiphertext" BYTEA,
ADD COLUMN "filterPluginSecretIv" BYTEA,
ADD COLUMN "filterPluginSecretAuthTag" BYTEA;

CREATE TABLE "FilterPluginObject" (
    "pluginId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "objectId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "FilterPluginObject_pkey" PRIMARY KEY ("pluginId","key")
);
