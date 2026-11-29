-- An agent that reads the household and acts on rules (`agent:rulesOnly`): with `agent:readOnly`, the
-- one an agent may use through remote access, as an assistant at the MCP address does.
ALTER TABLE "PairedDevice" DROP CONSTRAINT "PairedDevice_scope_check";
ALTER TABLE "PairedDevice" ADD CONSTRAINT "PairedDevice_scope_check" CHECK ("scope" IN ('app:full', 'app:rulesOnly', 'agent:full', 'agent:rulesOnly', 'agent:readOnly', 'me:askOnly'));
ALTER TABLE "Pairing" DROP CONSTRAINT "Pairing_scope_check";
ALTER TABLE "Pairing" ADD CONSTRAINT "Pairing_scope_check" CHECK ("scope" IS NULL OR "scope" IN ('app:full', 'app:rulesOnly', 'agent:full', 'agent:rulesOnly', 'agent:readOnly', 'me:askOnly'));
