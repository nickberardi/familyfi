-- The UniFi site's name, so Settings names the site instead of showing its ID.

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "unifiSiteName" TEXT;
