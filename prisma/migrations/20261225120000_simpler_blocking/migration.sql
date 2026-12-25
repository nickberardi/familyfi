-- A rule's lift for everyone is a pause, whichever verb made it. One group's or device's keeps its kind.
ALTER TABLE "Rule" DROP COLUMN "pauseKind";

-- Every rule that blocks categories, apps or websites has been `filter` since rules_into_filter_plugin,
-- so `category` and `app` name nothing. That migration left out only the built-in rules and a group's
-- hidden pause rule; of those, any row still holding one is an all-internet rule, so it becomes that.
ALTER TYPE "RuleKind" RENAME TO "RuleKind_old";
CREATE TYPE "RuleKind" AS ENUM ('internet', 'domain', 'filter');
ALTER TABLE "Rule" ALTER COLUMN "kind" TYPE "RuleKind"
  USING (CASE WHEN "kind"::text IN ('category', 'app') THEN 'internet' ELSE "kind"::text END)::"RuleKind";
DROP TYPE "RuleKind_old";
