-- The name an administrator gives a device in FamilyFi; sync never writes it.
ALTER TABLE "Device" ADD COLUMN "name" TEXT;
