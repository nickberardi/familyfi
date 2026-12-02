-- The device on the network each paired app runs on, which stays in its person's group.

-- CreateEnum
CREATE TYPE "NetworkMacSource" AS ENUM ('seen', 'chosen');

-- AlterTable
ALTER TABLE "PairedDevice" ADD COLUMN     "networkMac" TEXT,
ADD COLUMN     "networkMacSource" "NetworkMacSource",
ADD COLUMN     "notThisMac" TEXT;

-- CreateIndex
CREATE INDEX "PairedDevice_networkMac_idx" ON "PairedDevice"("networkMac");
