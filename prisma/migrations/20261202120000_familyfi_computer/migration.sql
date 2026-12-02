-- The computer FamilyFi runs on, which its policies leave out and no group holds.

-- CreateEnum
CREATE TYPE "FamilyfiMacSource" AS ENUM ('install', 'address', 'chosen');

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "familyfiMac" TEXT,
ADD COLUMN     "familyfiMacSource" "FamilyfiMacSource",
ADD COLUMN     "familyfiMovedFrom" TEXT,
ADD COLUMN     "familyfiNotice" BOOLEAN NOT NULL DEFAULT false;
