-- Remote access for AI assistants moves from a route to the household, set on Pair Agent apart from the route devices use.

-- CreateEnum
CREATE TYPE "AssistantMode" AS ENUM ('off', 'devices', 'myDomain', 'cloudflare');

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "assistantAud" TEXT,
ADD COLUMN     "assistantMode" "AssistantMode" NOT NULL DEFAULT 'devices',
ADD COLUMN     "assistantReachedAt" TIMESTAMPTZ(3),
ADD COLUMN     "assistantTeamDomain" TEXT,
ADD COLUMN     "assistantUrl" TEXT;

-- A route that let assistants in through Cloudflare Access keeps them in, as the household's own
-- assistant address: the published route's first, then the first by priority.
UPDATE "Household" AS h
SET "assistantMode" = 'cloudflare', "assistantUrl" = r."assistantUrl", "assistantTeamDomain" = r."cloudflareAccessTeamDomain", "assistantAud" = r."cloudflareAccessAud"
FROM (
    SELECT DISTINCT ON (e."householdId") e."householdId", e."assistantUrl", e."cloudflareAccessTeamDomain", e."cloudflareAccessAud"
    FROM "ConnectionEndpoint" AS e
    JOIN "Household" AS o ON o."id" = e."householdId"
    WHERE e."assistantUrl" IS NOT NULL
    ORDER BY e."householdId", (e."id" IS NOT DISTINCT FROM o."remoteEndpointId") DESC, e."priority", e."createdAt"
) AS r
WHERE h."id" = r."householdId";

-- AlterTable
ALTER TABLE "ConnectionEndpoint" DROP CONSTRAINT "ConnectionEndpoint_assistant_check";
ALTER TABLE "ConnectionEndpoint" DROP COLUMN "assistantUrl",
DROP COLUMN "cloudflareAccessAud",
DROP COLUMN "cloudflareAccessTeamDomain";

-- My domain needs its address, and Cloudflare Access its address, team domain and AUD tag.
ALTER TABLE "Household" ADD CONSTRAINT "Household_assistant_check" CHECK (
    ("assistantMode" <> 'myDomain' OR "assistantUrl" IS NOT NULL)
    AND ("assistantMode" <> 'cloudflare' OR ("assistantUrl" IS NOT NULL AND "assistantTeamDomain" IS NOT NULL AND "assistantAud" IS NOT NULL))
);
