import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "@/lib/filter-items";

/** What a rule blocks, as its `filterValues`: UniFi categories or apps by id, or websites. Spread several to mix them. */
export const categories = (...ids: number[]): Record<string, boolean> => Object.fromEntries(ids.map((id) => [dpiCategoryItem(id), true]));
export const apps = (...ids: number[]): Record<string, boolean> => Object.fromEntries(ids.map((id) => [dpiAppItem(id), true]));
export const websites = (...names: string[]): Record<string, string[]> => ({ [BLOCKED_WEBSITES]: names });
