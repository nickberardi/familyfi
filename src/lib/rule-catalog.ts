/**
 * The categories and apps a rule can block, from the gateway's own DPI catalogs: a search
 * (`?filter=`) finds the names containing it, whatever their case, so whatever the gateway
 * supports can be found.
 */
import type { ApiRequest } from "./api-client";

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
