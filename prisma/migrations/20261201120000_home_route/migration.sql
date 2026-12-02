-- FamilyFi's own route on the home network: phones pair and learn the current routes over it at home.

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "homeCertificate" TEXT,
ADD COLUMN     "homeEndpointId" TEXT,
ADD COLUMN     "homeKeyAuthTag" BYTEA,
ADD COLUMN     "homeKeyCiphertext" BYTEA,
ADD COLUMN     "homeKeyIv" BYTEA;
