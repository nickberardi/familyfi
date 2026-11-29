-- An `own` Cloudflare route may name an assistant address, behind its own Cloudflare Access application with Managed OAuth; each Cloudflare identity there links once to the agent it paired.

-- AlterTable
ALTER TABLE "ConnectionEndpoint" ADD COLUMN     "cloudflareAccessAud" TEXT,
ADD COLUMN     "cloudflareAccessTeamDomain" TEXT,
ADD COLUMN     "assistantUrl" TEXT;

-- CreateTable
CREATE TABLE "CloudflareAccessIdentity" (
    "teamDomain" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "refreshTokenCiphertext" BYTEA NOT NULL,
    "refreshTokenIv" BYTEA NOT NULL,
    "refreshTokenAuthTag" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CloudflareAccessIdentity_pkey" PRIMARY KEY ("teamDomain","subject")
);

-- CreateIndex
CREATE UNIQUE INDEX "CloudflareAccessIdentity_deviceId_key" ON "CloudflareAccessIdentity"("deviceId");

-- AddForeignKey
ALTER TABLE "CloudflareAccessIdentity" ADD CONSTRAINT "CloudflareAccessIdentity_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "PairedDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The three are set together or not at all.
ALTER TABLE "ConnectionEndpoint" ADD CONSTRAINT "ConnectionEndpoint_assistant_check" CHECK (("assistantUrl" IS NULL) = ("cloudflareAccessTeamDomain" IS NULL) AND ("assistantUrl" IS NULL) = ("cloudflareAccessAud" IS NULL));
