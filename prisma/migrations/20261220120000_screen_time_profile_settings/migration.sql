-- Settings a child's iPhone or iPad switches while a Screen Time profile is on: four Apple settings,
-- each on or off, and the web filter, with the only websites that open while it is `only`.
CREATE TYPE "AppleScreenTimeWebFilter" AS ENUM ('off', 'adult', 'only');

ALTER TABLE "AppleScreenTimeProfile" ADD COLUMN     "denyAddingFriends" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "denyAppInstallation" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "denyMultiplayerGaming" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "denySiri" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "webDomains" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "webFilter" "AppleScreenTimeWebFilter" NOT NULL DEFAULT 'off';

-- One home per fact: the websites are there exactly while the filter is `only`.
ALTER TABLE "AppleScreenTimeProfile" ADD CONSTRAINT "AppleScreenTimeProfile_webDomains_check" CHECK (("webFilter" = 'only') = (cardinality("webDomains") > 0));
