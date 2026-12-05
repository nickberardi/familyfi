-- FamilyFi Me on a TV pairs as its own client type (`me-tv`), holding `me:askOnly`, signed in for a
-- Things group.
ALTER TABLE "PairedDevice" DROP CONSTRAINT "PairedDevice_clientType_check";
ALTER TABLE "PairedDevice" ADD CONSTRAINT "PairedDevice_clientType_check" CHECK ("clientType" IN ('app', 'app-watch', 'app-controls', 'me', 'me-watch', 'me-tv', 'agent', 'home-assistant'));
ALTER TABLE "Pairing" DROP CONSTRAINT "Pairing_clientType_check";
ALTER TABLE "Pairing" ADD CONSTRAINT "Pairing_clientType_check" CHECK ("clientType" IN ('app', 'app-watch', 'app-controls', 'me', 'me-watch', 'me-tv', 'agent', 'home-assistant'));
