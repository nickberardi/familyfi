import { applyIntegrationEnv, ensureTestDatabase } from "../helpers/test-env";

/**
 * The test database and its migrations, once per run before any file. Each file's setup
 * (setup.ts) only points at it: running `prisma migrate deploy` for every file cost a second or
 * two each, one file after another. The environment is put back afterwards, so the unit project
 * of a coverage run, which shares this process, never sees the integration database.
 */
export default async function setup() {
  // scripts/test.py lists tests (`vitest list`) without a database; it sets this only while listing.
  if (process.env.FAMILYFI_TEST_DISCOVERY) return;
  const saved = { ...process.env };
  try {
    applyIntegrationEnv();
    await ensureTestDatabase();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}
