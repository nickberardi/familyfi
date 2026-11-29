-- The house's area (a circle) and its Wi-Fi names, which phones use to tell which of a family's houses they are at.
ALTER TABLE "Household" ADD COLUMN "houseLatitude" DOUBLE PRECISION,
ADD COLUMN "houseLongitude" DOUBLE PRECISION,
ADD COLUMN "houseRadiusMeters" INTEGER,
ADD COLUMN "wifiNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
