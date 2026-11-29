-- Where the UniFi console's map puts the site, offered to fill the house's area in.
ALTER TABLE "Household" ADD COLUMN "consoleLatitude" DOUBLE PRECISION;
ALTER TABLE "Household" ADD COLUMN "consoleLongitude" DOUBLE PRECISION;
ALTER TABLE "Household" ADD COLUMN "consoleRadiusMeters" INTEGER;
