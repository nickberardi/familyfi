import { UpstreamSource, type Prisma } from "@prisma/client";
import {
  UPSTREAM_CATEGORY_DOMAINS,
  UPSTREAM_SEED_BLOCKED_WEBSITES,
  UPSTREAM_SEED_CATEGORIES,
  type UpstreamSeedCategory,
} from "@/lib/upstream-domains";
import { withUpstreamLock } from "./upstream/transaction";

/**
 * Reconcile the shipped seed in `src/lib/upstream-domains.ts` against the database.
 *
 * This runs on every boot, beside `ensureRecoveryAccount()`, because it is the only
 * place a real deployment creates app-owned rows — `dev-seed.ts` runs only outside `prod`
 * and a migration cannot import the seed module. Running it every boot is also what
 * makes a release's new canary domains arrive in an existing household.
 *
 * What it will and will not touch:
 *
 * - A missing seed category is created; its label and monogram then follow the seed
 *   on every boot, so renaming a category in a release reaches existing households.
 * - The same holds for the websites a category's rules block too (`UPSTREAM_SEED_BLOCKED_WEBSITES`).
 * - A missing seed domain is inserted active. **This is how an upgrade delivers new
 *   domains.**
 * - A seed domain the household removed keeps its `removedAt`. Re-adding it here
 *   would silently undo a deliberate edit on the next restart.
 * - A seed domain that has since left the shipped seed is left alone rather than
 *   deleted: retiring a canary should not remove a domain a household relies on.
 * - A custom category occupying a new seed slug moves to an unused `-custom` slug.
 *   Its id, label, source, domains and checks stay attached and unchanged.
 *
 * Deliberately does not call `enqueueChange`: a `ChangeResult` would sit `pending` forever
 * while UniFi is unconfigured (`reconciliation.ts` bails before settling anything). The samples
 * never produce a UniFi policy; a seeded blocked website reaches the gateway on the next sync pass.
 */
export async function ensureUpstreamCategories(): Promise<void> {
  for (const seed of UPSTREAM_SEED_CATEGORIES) {
    await ensureSeedCategory(seed);
  }
}

/**
 * Where a household's own category goes when a seed takes its slug: `<slug>-custom`, then
 * `<slug>-custom-2` and on, the first no category has. `taken` adds slugs about to be written.
 */
export async function customSlugFor(tx: Prisma.TransactionClient, slug: string, taken: ReadonlySet<string> = new Set()): Promise<string> {
  const base = `${slug}-custom`;
  let candidate = base;
  let suffix = 2;
  while (taken.has(candidate) || (await tx.upstreamCategory.findUnique({ where: { slug: candidate } }))) {
    candidate = `${base}-${suffix++}`;
  }
  return candidate;
}

async function ensureSeedCategory(seed: UpstreamSeedCategory): Promise<void> {
  await withUpstreamLock(async (tx) => {
    const existing = await tx.upstreamCategory.findUnique({ where: { slug: seed.slug } });
    if (existing?.source === UpstreamSource.user) {
      await tx.upstreamCategory.update({ where: { id: existing.id }, data: { slug: await customSlugFor(tx, seed.slug) } });
    }
    const category = await tx.upstreamCategory.upsert({
      where: { slug: seed.slug },
      // Label and monogram follow the seed; `enabled` and membership do not.
      update: existing?.source === UpstreamSource.seed &&
        existing.label === seed.label && existing.monogram === seed.monogram
        ? {}
        : { label: seed.label, monogram: seed.monogram },
      create: {
        slug: seed.slug,
        label: seed.label,
        monogram: seed.monogram,
        source: UpstreamSource.seed,
      },
      select: { id: true },
    });

    const blocked = UPSTREAM_SEED_BLOCKED_WEBSITES[seed.slug] ?? [];
    if (blocked.length > 0) {
      // Like the samples: a seeded website the household removed keeps its removal.
      await tx.upstreamBlockedWebsite.createMany({
        data: blocked.map((domain) => ({ categoryId: category.id, domain, source: UpstreamSource.seed })),
        skipDuplicates: true,
      });
    }

    const seeded = UPSTREAM_CATEGORY_DOMAINS[seed.slug];
    if (seeded.length === 0) return;

    const domains = await tx.upstreamDomain.findMany({
      where: { categoryId: category.id, domain: { in: [...seeded] } },
      select: { domain: true },
    });
    const known = new Set(domains.map((row) => row.domain));
    const missing = seeded.filter((domain) => !known.has(domain));
    if (missing.length === 0) return;

    await tx.upstreamDomain.createMany({
      data: missing.map((domain) => ({
        categoryId: category.id,
        domain,
        source: UpstreamSource.seed,
      })),
      // A concurrent boot may have inserted the same row between the read and the write.
      skipDuplicates: true,
    });
  });
}
