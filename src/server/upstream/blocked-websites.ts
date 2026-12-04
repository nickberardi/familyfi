import { UpstreamSource } from "@prisma/client";
import { CURATED_CATEGORY_SLOTS, type CategoryWebsites } from "@/lib/rules";
import { prisma } from "../db";
import { domainBlock } from "../upstream-categories";

/**
 * The websites each curated slot blocks too: the domains on Categories whose Block switch is on,
 * what a category rule's websites policies block and what its policy names follow. Removed domains,
 * and seeded ones the gateway's category already has, are left out.
 */
export async function categoryWebsites(): Promise<CategoryWebsites> {
  const rows = await prisma().upstreamDomain.findMany({
    where: {
      blocked: true,
      removedAt: null,
      category: { source: UpstreamSource.seed, slug: { in: CURATED_CATEGORY_SLOTS.map((slot) => slot.slot) } },
    },
    select: { domain: true, source: true, blocked: true, category: { select: { slug: true } } },
    orderBy: { domain: "asc" },
  });
  const websites: Record<string, string[]> = {};
  for (const row of rows) if (domainBlock(row.category, row) === "on") (websites[row.category.slug] ??= []).push(row.domain);
  return websites as CategoryWebsites;
}
