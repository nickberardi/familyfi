-- Whether the filtering service sees each group's lookups, as the last sync pass found it (#594).
CREATE TYPE "GroupProtection" AS ENUM ('observed', 'not_observed', 'unknown');

ALTER TABLE "Group" ADD COLUMN "protection" "GroupProtection" NOT NULL DEFAULT 'unknown';
