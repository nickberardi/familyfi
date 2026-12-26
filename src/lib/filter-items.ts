/** The ids of the filter items that stand for a gateway category, a gateway app and the website list. */

export const BLOCKED_WEBSITES = "BLOCKED_WEBSITES";
/** When on, the website list goes into the gateway's content filter instead of a firewall policy. */
export const WEBSITES_CONTENT_FILTER = "WEBSITES_CONTENT_FILTER";
export const dpiCategoryItem = (id: number) => `DPI_CATEGORY_${id}`; // not shown: an item's id
export const dpiAppItem = (id: number) => `DPI_APP_${id}`; // not shown: an item's id

/** The DPI id an item id names, or null. */
export function dpiItemId(itemId: string): { kind: "category" | "app"; id: number } | null {
  const match = /^DPI_(CATEGORY|APP)_(\d+)$/.exec(itemId);
  return match ? { kind: match[1] === "APP" ? "app" : "category", id: Number(match[2]) } : null; // not shown: an item's id
}
