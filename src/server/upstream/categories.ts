import { UpstreamSource, type UpstreamCategory, type UpstreamDomain } from "@prisma/client";
import { z } from "zod";
import { messageText, say } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import { prisma } from "../db";
import { MAX_RULE_DOMAINS } from "@/lib/rules";
import { enqueueChange } from "../changes";
import { ApiError } from "../http";
import { errorText } from "../message-error";
import {
  categoryBlocksWebsites,
  categoryLabel,
  domainBlock,
  assertCategoryDeletable,
  assertCategoryFound,
  checkIsFresh,
  diffDomains,
  normalizeDomains,
  publicUpstreamCategory,
  publicUpstreamCheck,
  slugifyCategoryLabel,
  suggestedMonogram,
} from "../upstream-categories";
import { refreshResolverContexts } from "./discovery";
import { probeCategory, probeEnabledCategories } from "./probe";
import { withUpstreamLock } from "./transaction";

/**
 * Reporting only, but for one switch. A category's `domains` only check a resolver, except those
 * whose Block switch is on, on a category a rule can block: every rule blocking the category blocks
 * them too. A save that changes which of them reach the gateway enqueues a change and answers with it.
 */

const WITH_CHILDREN = { domains: true, checks: true } as const;

/** What `POST /upstream/categories` may carry. */
export const UpstreamCategoryCreateBody = z.object({
  label: z.string().min(1).max(60),
  monogram: z.string().min(1).max(4).optional(),
  domains: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
});

/** What `PATCH /upstream/categories/{id}` may carry. `domains` is the whole active list, replacing what is there. */
export const UpstreamCategoryUpdateBody = z.object({
  label: z.string().min(1).max(60).optional(),
  monogram: z.string().min(1).max(4).optional(),
  enabled: z.boolean().optional(),
  domains: z.array(z.string()).optional(),
  /** Every domain whose Block switch is on, the rest off, like `domains` the whole list. */
  blockedWebsites: z.array(z.string()).max(MAX_RULE_DOMAINS).optional(),
});

function categoryNotFound() {
  return new ApiError(404, "not_found", say("errors.categoryNotFound"));
}

/** The refusal for whatever a category helper threw, with this code for what brought none. An error that isn't FamilyFi's keeps its own words. */
function refusal(error: unknown, code: string) {
  const thrown = error as { status?: number; code?: string };
  return new ApiError(thrown.status ?? 400, thrown.code ?? code, errorText(error));
}

export async function listUpstreamCategories(words: Words) {
  await refreshResolverContexts();
  const categories = await prisma().upstreamCategory.findMany({
    include: WITH_CHILDREN,
    orderBy: [{ source: "asc" }, { label: "asc" }],
  });
  return categories.map((category) => publicUpstreamCategory(category, words));
}

export async function getUpstreamCategory(id: string, words: Words) {
  await refreshResolverContexts();
  const category = await prisma().upstreamCategory.findUnique({ where: { id }, include: WITH_CHILDREN });
  if (!category) throw categoryNotFound();
  return publicUpstreamCategory(category, words);
}

export async function createUpstreamCategory(input: { label: string; monogram?: string; domains?: string[]; enabled?: boolean }, words: Words) {
  let slug: string;
  let domains: string[];
  try {
    slug = slugifyCategoryLabel(input.label);
    domains = normalizeDomains(input.domains ?? []);
  } catch (error) {
    throw refusal(error, "invalid_request");
  }

  const category = await withUpstreamLock(async (tx) => {
    const taken = await tx.upstreamCategory.findUnique({ where: { slug }, select: { id: true } });
    if (taken) return null;

    return tx.upstreamCategory.create({
      data: {
        slug,
        label: input.label.trim(),
        monogram: (input.monogram ?? suggestedMonogram(input.label)).toUpperCase(),
        source: UpstreamSource.user,
        enabled: input.enabled ?? true,
        domains: {
          create: domains.map((domain) => ({ domain, source: UpstreamSource.user })),
        },
      },
      include: WITH_CHILDREN,
    });
  });
  if (!category) throw new ApiError(409, "slug_taken", say("errors.categoryNameTaken"));
  return publicUpstreamCategory(category, words);
}

/**
 * `domains` is the whole *active* list, replaced wholesale — the same shape as a rule's
 * `filterValues`. Including a struck-through seeded domain restores it; leaving one
 * out strikes it. Deliberately not add/remove sub-routes, so the client never has
 * to know which case a given edit is.
 */
export async function updateUpstreamCategory(
  id: string,
  input: { label?: string; monogram?: string; enabled?: boolean; domains?: string[]; blockedWebsites?: string[] },
  words: Words,
) {
  const existing = await prisma().upstreamCategory.findUnique({ where: { id }, include: WITH_CHILDREN });
  if (!existing) throw categoryNotFound();

  // A seeded label follows the shipped seed on the next boot, so editing it here
  // would silently revert. Say so rather than accepting a write that will not last.
  if (existing.source === UpstreamSource.seed && input.label !== undefined) {
    throw new ApiError(409, "seed_category", say("errors.categoryBuiltInName"));
  }

  if (input.blockedWebsites !== undefined && !categoryBlocksWebsites(existing)) {
    throw new ApiError(409, "category_not_blockable", say("errors.categoryNoBlockRule"));
  }

  let nextDomains: string[] | undefined;
  let nextBlocked: string[] | undefined;
  try {
    nextDomains = input.domains ? normalizeDomains(input.domains) : undefined;
    nextBlocked = input.blockedWebsites ? normalizeDomains(input.blockedWebsites) : undefined;
  } catch (error) {
    throw refusal(error, "invalid_domain");
  }

  // Every domain switched on must be one of the category's own after this save, and not one the
  // gateway's category already has; checked before anything is written.
  if (nextBlocked) {
    const listed = new Set(nextDomains ?? existing.domains.filter((domain) => domain.removedAt === null).map((domain) => domain.domain));
    for (const domain of nextBlocked) {
      const row = existing.domains.find((candidate) => candidate.domain === domain);
      if (row && domainBlock(existing, row) === "gateway") {
        throw new ApiError(400, "invalid_domain", say("errors.categoryAlreadyBlocks", { category: categoryLabel(existing), domain }));
      }
      if (!listed.has(domain)) throw new ApiError(400, "invalid_domain", say("errors.categoryDomainMissing", { category: categoryLabel(existing), domain }));
    }
  }
  const blockedBefore = blockedDomains(existing);

  if (nextDomains) {
    const diff = diffDomains(existing.domains, nextDomains);
    const now = new Date();
    await prisma().$transaction([
      ...(diff.insert.length
        ? [
            prisma().upstreamDomain.createMany({
              data: diff.insert.map((domain) => ({ categoryId: existing.id, domain, source: UpstreamSource.user })),
              skipDuplicates: true,
            }),
          ]
        : []),
      ...(diff.restore.length
        ? [prisma().upstreamDomain.updateMany({ where: { categoryId: existing.id, domain: { in: diff.restore } }, data: { removedAt: null } })]
        : []),
      ...(diff.tombstone.length
        ? [prisma().upstreamDomain.updateMany({ where: { categoryId: existing.id, domain: { in: diff.tombstone } }, data: { removedAt: now } })]
        : []),
      ...(diff.delete.length
        ? [prisma().upstreamDomain.deleteMany({ where: { categoryId: existing.id, domain: { in: diff.delete }, source: UpstreamSource.user } })]
        : []),
    ]);
  }

  if (nextBlocked) {
    await prisma().$transaction([
      prisma().upstreamDomain.updateMany({ where: { categoryId: existing.id, removedAt: null, domain: { in: nextBlocked } }, data: { blocked: true } }),
      prisma().upstreamDomain.updateMany({ where: { categoryId: existing.id, removedAt: null, domain: { notIn: nextBlocked } }, data: { blocked: false } }),
    ]);
  }

  const category = await withUpstreamLock(async (tx) => {
    if (input.enabled === false) await tx.upstreamCheck.deleteMany({ where: { categoryId: id } });
    return tx.upstreamCategory.update({
      where: { id },
      data: {
        ...(input.label !== undefined ? { label: input.label.trim() } : {}),
        ...(input.monogram !== undefined ? { monogram: input.monogram.toUpperCase() } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.enabled === false ? { disabledAt: new Date() } : {}),
      },
      include: WITH_CHILDREN,
    });
  });
  // Only the domains switched on reach the gateway, through the rules that block this category, so
  // only a save that changes which of them are active and on enqueues a change.
  const blockedAfter = blockedDomains(category);
  const change = blockedBefore.join() !== blockedAfter.join() ? await enqueueChange("category") : undefined;
  return { category: publicUpstreamCategory(category, words), ...(change ? { change } : {}) };
}

/** The category's active domains whose Block switch is on, sorted; none on a category no rule blocks. */
function blockedDomains(category: UpstreamCategory & { domains: UpstreamDomain[] }) {
  if (!categoryBlocksWebsites(category)) return [];
  return category.domains
    .filter((domain) => domain.removedAt === null && domainBlock(category, domain) === "on")
    .map((domain) => domain.domain)
    .sort();
}

export async function deleteUpstreamCategory(id: string) {
  const category = await prisma().upstreamCategory.findUnique({ where: { id }, include: WITH_CHILDREN });
  try {
    assertCategoryFound(category);
    assertCategoryDeletable(category);
  } catch (error) {
    throw refusal(error, "invalid_request");
  }
  // Domains and the check row cascade.
  await prisma().upstreamCategory.delete({ where: { id } });
}

/**
 * The design's per-category "Check now". Always answers with the resulting
 * verdict, including `unknown` when the resolver could not be reached — a failed
 * sweep is a result to show, not a request that errored.
 */
export async function checkUpstreamCategory(id: string, words: Words) {
  const exists = await prisma().upstreamCategory.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw categoryNotFound();

  await probeCategory(id);
  const category = await prisma().upstreamCategory.findUnique({ where: { id }, include: WITH_CHILDREN });
  if (!category) throw categoryNotFound();
  return publicUpstreamCategory(category, words);
}

/** Latest verdict per category, without the domain lists. */
export async function listUpstreamChecks(words: Words) {
  await refreshResolverContexts();
  const checks = await prisma().upstreamCheck.findMany({
    include: { category: { select: { slug: true, label: true, source: true } } },
    orderBy: { checkedAt: "desc" },
  });
  return checks
    .filter((check) => checkIsFresh(check))
    .map((check) => ({ categoryId: check.categoryId, slug: check.category.slug, label: messageText(categoryLabel(check.category), words), ...publicUpstreamCheck(check, words) }));
}

/** One sweep over every category with checking on. Disabled ones keep their result. */
export async function runUpstreamChecks() {
  const outcomes = await probeEnabledCategories();
  return outcomes.map((outcome) => ({
    categoryId: outcome.categoryId,
    slug: outcome.slug,
    verdict: outcome.verdict,
    blockedCount: outcome.blockedCount,
    totalCount: outcome.totalCount,
  }));
}
