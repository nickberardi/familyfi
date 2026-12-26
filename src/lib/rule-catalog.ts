/**
 * The categories and apps a rule can block, from the gateway's own DPI catalogs: a search
 * (`?filter=`) finds the names containing it, whatever their case, so whatever the gateway
 * supports can be found.
 */
import { dateLocale } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import { curatedLabel, CURATED_CATEGORY_SLOTS } from "./rules";

export type CatalogItem = { id: number; name: string };
export type CatalogKind = "category" | "app";

/** Where each kind of rule finds what it can block. */
export const CATALOG_SOURCES = {
  category: { path: "/api/v1/dpi/categories", key: "categories" },
  app: { path: "/api/v1/dpi/applications", key: "applications" },
} as const;

/** The catalog's entries matching a search; an empty search lists them all. */
export function searchCatalog(request: ApiRequest, kind: CatalogKind, filter: string): Promise<CatalogItem[]> {
  const source = CATALOG_SOURCES[kind];
  return request<Record<string, CatalogItem[] | undefined>>(`${source.path}${filter ? `?filter=${encodeURIComponent(filter)}` : ""}`).then(
    (res) => res[source.key] ?? [],
  );
}

/** The most matches a search shows. */
export const CATALOG_RESULTS_SHOWN = 30;

/** The curated categories a search matches by their familiar name: the gateway knows "Video" as "Media streaming". */
export function catalogFamiliar(kind: CatalogKind, filter: string, words: Words): CatalogItem[] {
  const lower = (text: string) => text.toLocaleLowerCase(dateLocale(words));
  const query = lower(filter.trim());
  if (kind !== "category" || !query) return [];
  return CURATED_CATEGORY_SLOTS.filter((item) => lower(curatedLabel(item, words)).includes(query)).map((item) => ({ id: item.categoryId, name: item.catalogName }));
}

/** What a search offers to add: familiar names first, then the catalog's answers, never one already picked. */
export function catalogMatches(kind: CatalogKind, filter: string, found: CatalogItem[], targetIds: number[], words: Words): CatalogItem[] {
  const familiar = catalogFamiliar(kind, filter, words);
  return [...familiar, ...found.filter((item) => !familiar.some((known) => known.id === item.id))].filter((item) => !targetIds.includes(item.id));
}

export function catalogCopy(kind: CatalogKind, { t }: Words) {
  const apps = kind === "app";
  return {
    search: t(apps ? "rules.searchApps" : "rules.searchCategories"),
    placeholder: t(apps ? "rules.searchAppsPlaceholder" : "rules.searchCategoriesPlaceholder"),
    matches: t(apps ? "rules.searchAppsMatches" : "rules.searchCategoriesMatches"),
    none: (search: string) => t(apps ? "rules.searchAppsNone" : "rules.searchCategoriesNone", { search }),
    failed: t(apps ? "rules.searchAppsFailed" : "rules.searchCategoriesFailed"),
    note: t(apps ? "rules.searchAppsNote" : "rules.searchCategoriesNote"),
  };
}
