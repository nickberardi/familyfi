import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { UpstreamSource } from "@prisma/client";
import { UPSTREAM_CATEGORY_DOMAINS, UPSTREAM_SEED_CATEGORIES } from "@/lib/upstream-domains";
import { prisma } from "@/server/db";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { resetDatabase } from "../helpers/db";

async function categoryBySlug(slug: string) {
  return prisma().upstreamCategory.findUnique({
    where: { slug },
    include: { domains: true },
  });
}

describe("upstream seed reconcile", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("seeds every shipped category and its domains", async () => {
    await ensureUpstreamCategories();

    const categories = await prisma().upstreamCategory.findMany();
    expect(categories).toHaveLength(UPSTREAM_SEED_CATEGORIES.length);
    expect(categories.every((category) => category.source === UpstreamSource.seed)).toBe(true);

    const video = await categoryBySlug("video");
    expect(video?.label).toBe("Video");
    expect(video?.monogram).toBe("VID");
    expect(video?.domains).toHaveLength(UPSTREAM_CATEGORY_DOMAINS.video.length);
    expect(video?.domains.every((domain) => domain.source === UpstreamSource.seed)).toBe(true);
    expect(video?.domains.every((domain) => domain.removedAt === null)).toBe(true);
  });

  it("is idempotent across boots", async () => {
    await ensureUpstreamCategories();
    const before = await prisma().upstreamDomain.count();
    const stamps = await prisma().upstreamCategory.findMany({
      select: { slug: true, updatedAt: true },
      orderBy: { slug: "asc" },
    });

    await ensureUpstreamCategories();

    expect(await prisma().upstreamDomain.count()).toBe(before);
    expect(await prisma().upstreamCategory.count()).toBe(UPSTREAM_SEED_CATEGORIES.length);
    const after = await prisma().upstreamCategory.findMany({
      select: { slug: true, updatedAt: true },
      orderBy: { slug: "asc" },
    });
    expect(after).toEqual(stamps);
  });

  /** A release that adds a canary must reach a household that already ran the seed. */
  it("delivers a newly shipped domain on the next boot", async () => {
    await ensureUpstreamCategories();
    const video = await categoryBySlug("video");
    await prisma().upstreamDomain.delete({
      where: { categoryId_domain: { categoryId: video!.id, domain: "netflix.com" } },
    });

    await ensureUpstreamCategories();

    const reseeded = await categoryBySlug("video");
    const netflix = reseeded?.domains.find((domain) => domain.domain === "netflix.com");
    expect(netflix).toBeTruthy();
    expect(netflix?.source).toBe(UpstreamSource.seed);
    expect(netflix?.removedAt).toBeNull();
  });

  /** The requirement most likely to regress: a removal is a decision, not a gap to refill. */
  it("keeps a removed seed domain removed across boots", async () => {
    await ensureUpstreamCategories();
    const video = await categoryBySlug("video");
    await prisma().upstreamDomain.update({
      where: { categoryId_domain: { categoryId: video!.id, domain: "youtube.com" } },
      data: { removedAt: new Date() },
    });

    await ensureUpstreamCategories();

    const reseeded = await categoryBySlug("video");
    const youtube = reseeded?.domains.find((domain) => domain.domain === "youtube.com");
    expect(youtube?.removedAt).not.toBeNull();
    expect(reseeded?.domains).toHaveLength(UPSTREAM_CATEGORY_DOMAINS.video.length);
  });

  it("never touches a custom category or a customer-added domain", async () => {
    await ensureUpstreamCategories();
    const custom = await prisma().upstreamCategory.create({
      data: { slug: "homework", label: "Homework", monogram: "HW", source: UpstreamSource.user },
    });
    await prisma().upstreamDomain.create({
      data: { categoryId: custom.id, domain: "chegg.com", source: UpstreamSource.user },
    });
    const video = await categoryBySlug("video");
    await prisma().upstreamDomain.create({
      data: { categoryId: video!.id, domain: "mubi.com", source: UpstreamSource.user },
    });

    await ensureUpstreamCategories();

    const stillThere = await categoryBySlug("homework");
    expect(stillThere?.source).toBe(UpstreamSource.user);
    expect(stillThere?.label).toBe("Homework");
    expect(stillThere?.domains.map((domain) => domain.domain)).toEqual(["chegg.com"]);

    const reseeded = await categoryBySlug("video");
    const added = reseeded?.domains.find((domain) => domain.domain === "mubi.com");
    expect(added?.source).toBe(UpstreamSource.user);
    expect(added?.removedAt).toBeNull();
  });

  /** Retiring a canary should not delete a domain a household may now depend on. */
  it("leaves a domain that has left the shipped seed in place", async () => {
    await ensureUpstreamCategories();
    const video = await categoryBySlug("video");
    await prisma().upstreamDomain.create({
      data: { categoryId: video!.id, domain: "retired.example", source: UpstreamSource.seed },
    });

    await ensureUpstreamCategories();

    const reseeded = await categoryBySlug("video");
    expect(reseeded?.domains.map((domain) => domain.domain)).toContain("retired.example");
  });

  it("follows the seed for label and monogram after a release renames a category", async () => {
    await ensureUpstreamCategories();
    const video = await categoryBySlug("video");
    await prisma().upstreamCategory.update({
      where: { id: video!.id },
      data: { label: "Stale", monogram: "ZZ" },
    });

    await ensureUpstreamCategories();

    const reseeded = await categoryBySlug("video");
    expect(reseeded?.label).toBe("Video");
    expect(reseeded?.monogram).toBe("VID");
  });

  it("moves a conflicting custom slug without changing the customer's category or children", async () => {
    const custom = await prisma().upstreamCategory.create({
      data: {
        slug: "video", label: "My video list", monogram: "MY", enabled: false,
        source: UpstreamSource.user,
        domains: { create: { domain: "example.com", source: UpstreamSource.user } },
        checks: { create: { verdict: "open", blockedCount: 0, totalCount: 1, results: [], durationMs: 1 } },
      },
      include: { domains: true, checks: true },
    });
    await prisma().upstreamCategory.create({
      data: { slug: "video-custom", label: "Already taken", monogram: "AT", source: UpstreamSource.user },
    });

    await Promise.all([ensureUpstreamCategories(), ensureUpstreamCategories()]);

    const migrated = await prisma().upstreamCategory.findUniqueOrThrow({
      where: { id: custom.id }, include: { domains: true, checks: true },
    });
    expect(migrated).toEqual({ ...custom, slug: "video-custom-2", updatedAt: expect.any(Date) });
    const seed = await categoryBySlug("video");
    expect(seed?.id).not.toBe(custom.id);
    expect(seed?.source).toBe("seed");
    expect(seed?.domains).toHaveLength(UPSTREAM_CATEGORY_DOMAINS.video.length);
    await ensureUpstreamCategories();
    expect(await prisma().upstreamCategory.findUnique({ where: { id: custom.id } })).toMatchObject({
      slug: "video-custom-2", label: "My video list", source: "user", enabled: false,
    });
  });
});

/** Runs a migration's statements against this database, as `prisma migrate` would. */
async function runMigration(name: string) {
  const sql = readFileSync(path.join(__dirname, `../../prisma/migrations/${name}/migration.sql`), "utf8");
  for (const statement of sql.split(/;\s*$/m).map((part) => part.replace(/^--.*$/gm, "").trim()).filter(Boolean)) await prisma().$executeRawUnsafe(statement);
}

describe("moving websites to block onto the category's domains", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("switches on what the separate list blocked, and Peacock for a household that never had it", async () => {
    await ensureUpstreamCategories();
    const video = (await categoryBySlug("video"))!;
    const social = (await categoryBySlug("social"))!;
    // The schema as it was: the separate list, no switch.
    await prisma().$executeRawUnsafe(`ALTER TABLE "UpstreamDomain" DROP COLUMN "blocked"`);
    try {
      await runMigration("20261204010000_upstream_blocked_websites");
      const website = (categoryId: string, domain: string, removed = false) =>
        prisma().$executeRawUnsafe(
          `INSERT INTO "UpstreamBlockedWebsite" ("id", "categoryId", "domain", "source", "removedAt", "updatedAt") VALUES ($1, $2, $3, 'user', $4, now())`,
          `${categoryId}-${domain}`,
          categoryId,
          domain,
          removed ? new Date() : null,
        );
      // Social listed a website of its own and one it took out; Video never had the list.
      await website(social.id, "social.example.com");
      await website(social.id, "gone.example.com", true);

      await runMigration("20261204030000_upstream_domain_block");
    } finally {
      await prisma().$executeRawUnsafe(`ALTER TABLE "UpstreamDomain" ADD COLUMN IF NOT EXISTS "blocked" BOOLEAN NOT NULL DEFAULT false`);
      await prisma().$executeRawUnsafe(`DROP TABLE IF EXISTS "UpstreamBlockedWebsite"`);
    }

    const on = async (categoryId: string) =>
      (await prisma().upstreamDomain.findMany({ where: { categoryId, blocked: true }, orderBy: { domain: "asc" } })).map((row) => [row.domain, row.source]);
    expect(await on(video.id)).toEqual([["peacocktv.com", "seed"]]);
    expect(await on(social.id)).toEqual([["social.example.com", "user"]]);
    expect(await prisma().upstreamDomain.count({ where: { domain: "gone.example.com" } })).toBe(0);
  });
});
