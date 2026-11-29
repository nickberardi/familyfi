-- The address ranges of the house's networks, which phones match to tell which of a family's houses they are at.
ALTER TABLE "Household" ADD COLUMN "networkSubnets" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
