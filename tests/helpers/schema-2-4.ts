import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { prisma } from "@/server/db";

/*
 * The rule table as releases before 3.0 stored it, for the upgrade tests: `category` and `app` among
 * the rule kinds, and a kind on a rule's own pause.
 */

const SIMPLER_BLOCKING = readFileSync(join(process.cwd(), "prisma/migrations/20261225120000_simpler_blocking/migration.sql"), "utf8");

/** Runs a whole SQL file's text on one connection, as `prisma migrate` and `psql` do. */
export async function runSql(sql: string) {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(sql);
  } finally {
    await db.end();
  }
}

async function before30(): Promise<boolean> {
  const rows = await prisma().$queryRaw<unknown[]>`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Rule' AND column_name = 'pauseKind'`;
  return rows.length > 0;
}

/** Puts back what 3.0's migration takes away. */
export async function toSchema24() {
  if (await before30()) return;
  await runSql(`BEGIN;
ALTER TABLE "Rule" ADD COLUMN "pauseKind" "RuleLiftKind" NOT NULL DEFAULT 'pause';
ALTER TYPE "RuleKind" RENAME TO "RuleKind_new";
CREATE TYPE "RuleKind" AS ENUM ('internet', 'category', 'app', 'domain', 'filter');
ALTER TABLE "Rule" ALTER COLUMN "kind" TYPE "RuleKind" USING "kind"::text::"RuleKind";
DROP TYPE "RuleKind_new";
COMMIT;`);
}

/** Runs 3.0's own migration, and does nothing when it has run. */
export async function toSchema30() {
  if (await before30()) await runSql(`BEGIN;\n${SIMPLER_BLOCKING}\nCOMMIT;`);
}
