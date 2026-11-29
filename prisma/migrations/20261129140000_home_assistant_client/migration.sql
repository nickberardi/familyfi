-- Home Assistant pairs as its own client type (`home-assistant`), holding one scope,
-- `home-assistant:full`: what an agent with full access may do, and answering asks and installing
-- updates.
ALTER TABLE "PairedDevice" DROP CONSTRAINT "PairedDevice_clientType_check";
ALTER TABLE "PairedDevice" ADD CONSTRAINT "PairedDevice_clientType_check" CHECK ("clientType" IN ('app', 'app-watch', 'app-controls', 'me', 'me-watch', 'agent', 'home-assistant'));
ALTER TABLE "Pairing" DROP CONSTRAINT "Pairing_clientType_check";
ALTER TABLE "Pairing" ADD CONSTRAINT "Pairing_clientType_check" CHECK ("clientType" IN ('app', 'app-watch', 'app-controls', 'me', 'me-watch', 'agent', 'home-assistant'));
ALTER TABLE "PairedDevice" DROP CONSTRAINT "PairedDevice_scope_check";
ALTER TABLE "PairedDevice" ADD CONSTRAINT "PairedDevice_scope_check" CHECK ("scope" IN ('app:full', 'app:rulesOnly', 'agent:full', 'agent:rulesOnly', 'agent:readOnly', 'me:askOnly', 'home-assistant:full'));
ALTER TABLE "Pairing" DROP CONSTRAINT "Pairing_scope_check";
ALTER TABLE "Pairing" ADD CONSTRAINT "Pairing_scope_check" CHECK ("scope" IS NULL OR "scope" IN ('app:full', 'app:rulesOnly', 'agent:full', 'agent:rulesOnly', 'agent:readOnly', 'me:askOnly', 'home-assistant:full'));
