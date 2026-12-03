import { UpstreamSource } from "@prisma/client";
import { CURATED_CATEGORY_SLOTS, type CategoryWebsites } from "@/lib/rules";
import { prisma } from "../db";

/**
 * The websites each curated slot blocks too, from the household's Categories lists: what a category
 * rule's websites policies block, and what its policy names follow. Removed websites are left out.
 */
export async function categoryWebsites(): Promise<CategoryWebsites> {
  const rows = await prisma().upstreamBlockedWebsite.findMany({
    where: {
      removedAt: null,
      category: { source: UpstreamSource.seed, slug: { in: CURATED_CATEGORY_SLOTS.map((slot) => slot.slot) } },
    },
    select: { domain: true, category: { select: { slug: true } } },
    orderBy: { domain: "asc" },
  });
  const websites: Record<string, string[]> = {};
  for (const row of rows) (websites[row.category.slug] ??= []).push(row.domain);
  return websites as CategoryWebsites;
}
