-- Apple Screen Time profiles (FamilyFi Me on an iPhone or iPad): a parent's picks of apps for one
-- child, the rules each pick follows, and the apps that always stay on. Apple's pick is one value
-- only its devices read, so it is stored as it came, beside its three counts.
CREATE TYPE "AppleScreenTimeProfileMode" AS ENUM ('block', 'allowOnly');

CREATE TABLE "AppleScreenTimeProfile" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mode" "AppleScreenTimeProfileMode" NOT NULL,
    "selection" TEXT,
    "appCount" INTEGER NOT NULL DEFAULT 0,
    "categoryCount" INTEGER NOT NULL DEFAULT 0,
    "websiteCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AppleScreenTimeProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AppleScreenTimeProfileRule" (
    "groupId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,

    CONSTRAINT "AppleScreenTimeProfileRule_pkey" PRIMARY KEY ("ruleId", "groupId")
);

CREATE TABLE "AppleScreenTimeAlwaysAllowed" (
    "groupId" TEXT NOT NULL,
    "selection" TEXT NOT NULL,
    "appCount" INTEGER NOT NULL,
    "categoryCount" INTEGER NOT NULL,
    "websiteCount" INTEGER NOT NULL,

    CONSTRAINT "AppleScreenTimeAlwaysAllowed_pkey" PRIMARY KEY ("groupId")
);

CREATE INDEX "AppleScreenTimeProfile_groupId_idx" ON "AppleScreenTimeProfile"("groupId");
CREATE UNIQUE INDEX "AppleScreenTimeProfile_id_groupId_key" ON "AppleScreenTimeProfile"("id", "groupId");
CREATE INDEX "AppleScreenTimeProfileRule_profileId_idx" ON "AppleScreenTimeProfileRule"("profileId");

ALTER TABLE "AppleScreenTimeProfile" ADD CONSTRAINT "AppleScreenTimeProfile_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AppleScreenTimeProfileRule" ADD CONSTRAINT "AppleScreenTimeProfileRule_ruleId_groupId_fkey" FOREIGN KEY ("ruleId", "groupId") REFERENCES "RuleGroup"("ruleId", "groupId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AppleScreenTimeProfileRule" ADD CONSTRAINT "AppleScreenTimeProfileRule_profileId_groupId_fkey" FOREIGN KEY ("profileId", "groupId") REFERENCES "AppleScreenTimeProfile"("id", "groupId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AppleScreenTimeAlwaysAllowed" ADD CONSTRAINT "AppleScreenTimeAlwaysAllowed_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
