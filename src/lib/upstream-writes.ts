/**
 * Loading and changing DNS categories and the household resolver, as every client does. These are
 * reporting only, but for a category's domains whose Block switch is on, which reach the gateway
 * through the rules blocking it. All go straight to the API rather than through the household store, and a
 * failure rejects with the server's message.
 */
import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import { curatedSlotOfCategory, type CategoryWebsites } from "./rules";
import type { UpstreamCategoryRow, UpstreamResolverSettings } from "./upstream";

/** Every category, and the resolver when the server can describe one. */
export async function loadUpstreamCategories(request: ApiRequest) {
  const [categories, resolver] = await Promise.all([
    request<{ categories: UpstreamCategoryRow[] }>("/api/v1/upstream/categories"),
    request<{ resolver: UpstreamResolverSettings }>("/api/v1/upstream/resolver").catch(() => null),
  ]);
  return { categories: categories.categories, resolver: resolver?.resolver ?? null };
}

export function loadUpstreamCategory(request: ApiRequest, id: string) {
  return request<{ category: UpstreamCategoryRow }>(`/api/v1/upstream/categories/${id}`).then((res) => res.category);
}

/** Turn a category's automatic checks on or off; it never blocks or unblocks anything. */
export function setCategoryChecking(request: ApiRequest, category: Pick<UpstreamCategoryRow, "id">, enabled: boolean) {
  return request(`/api/v1/upstream/categories/${category.id}`, { method: "PATCH", body: { enabled } });
}

export function runAllChecks(request: ApiRequest) {
  return request("/api/v1/upstream/checks/run", { method: "POST" });
}

export function checkCategory(request: ApiRequest, category: Pick<UpstreamCategoryRow, "id">) {
  return request(`/api/v1/upstream/categories/${category.id}/check`, { method: "POST" });
}

/** Replace a category's active domains (`domainListAfter` in `upstream.ts` builds the list). */
export function patchCategoryDomains(request: ApiRequest, category: Pick<UpstreamCategoryRow, "id">, domains: string[]) {
  return request(`/api/v1/upstream/categories/${category.id}`, { method: "PATCH", body: { domains } });
}

/**
 * Replace the domains whose Block switch is on (`blockedListAfter` builds the list), which every
 * rule blocking the category blocks too. The gateway follows on the next sync.
 */
export function patchCategoryBlockedWebsites(request: ApiRequest, category: Pick<UpstreamCategoryRow, "id">, blockedWebsites: string[]) {
  return request(`/api/v1/upstream/categories/${category.id}`, { method: "PATCH", body: { blockedWebsites } });
}

/** The websites each category a rule can block blocks too, as the rule editor reads them. */
export function categoryWebsitesOf(categories: readonly UpstreamCategoryRow[]): CategoryWebsites {
  const websites: Record<string, string[]> = {};
  for (const category of categories) {
    const slot = curatedSlotOfCategory(category);
    if (!slot) continue;
    const active = category.domains.filter((row) => !row.removed && row.block === "on").map((row) => row.domain);
    if (active.length) websites[slot.slot] = active;
  }
  return websites as CategoryWebsites;
}

/** `categoryWebsitesOf` every category, for the rule editor; null when they can't be read, never "none". */
export function loadCategoryWebsites(request: ApiRequest): Promise<CategoryWebsites | null> {
  return request<{ categories: UpstreamCategoryRow[] }>("/api/v1/upstream/categories")
    .then((res) => categoryWebsitesOf(res.categories))
    .catch(() => null);
}

export function deleteCategory(request: ApiRequest, category: Pick<UpstreamCategoryRow, "id">) {
  return request(`/api/v1/upstream/categories/${category.id}`, { method: "DELETE" });
}

/** A custom category: report-only by construction, with a typed monogram when one is given. */
export function createCategory(request: ApiRequest, label: string, monogram: string) {
  return request("/api/v1/upstream/categories", {
    method: "POST",
    body: { label: label.trim(), ...(monogram.trim() ? { monogram: monogram.trim() } : {}) },
  });
}

/** Change the resolver's endpoint, its checking, or its schedule. */
export function updateResolver(
  request: ApiRequest,
  patch: Partial<Pick<UpstreamResolverSettings, "url" | "probeEnabled" | "probeTime" | "probeDays">>,
) {
  return request("/api/v1/upstream/resolver", { method: "PUT", body: patch });
}

/** Save a pasted DNS-over-HTTPS endpoint and start checking against it. */
export function saveResolverUrl(request: ApiRequest, url: string) {
  return updateResolver(request, { url: url.trim(), probeEnabled: true });
}

export function clearResolver(request: ApiRequest) {
  return request("/api/v1/upstream/resolver", { method: "DELETE" });
}

/** Whether a pasted endpoint is long enough to save. */
export function canSaveResolverUrl(url: string): boolean {
  return url.trim().length > 8;
}

export const categoriesCopy = ({ t }: Words) => ({
  title: t("settings.categoriesTitle"),
  subtitle: t("settings.categoriesSubtitle"),
  newCategory: t("settings.categoriesNewCategory"),
  stance: t("settings.categoriesStance"),
  count: (count: number) => t("settings.categoriesCount", { count }),
  checkAll: t("settings.categoriesCheckAll"),
  checkingLabel: (category: string) => t("settings.categoriesCheckingLabel", { category }),
  checkingTitle: t("settings.categoriesCheckingTitle"),
  rowDetail: (domains: number, detail: string) => `${t("settings.categoriesDomains", { count: domains })} · ${detail}`,
  loadFailed: t("settings.categoriesLoadFailed"),
  toggleFailed: t("settings.categoriesToggleFailed"),
  sweepFailed: t("settings.categoriesSweepFailed"),
  detail: {
    back: t("settings.categoryBack"),
    title: t("settings.categoryTitle"),
    notFoundTitle: t("settings.categoryNotFoundTitle"),
    notFoundLine: t("settings.categoryNotFoundLine"),
    retry: t("settings.categoryRetry"),
    loading: t("settings.categoryLoading"),
    loadFailed: t("settings.categoryLoadFailed"),
    checkNow: t("settings.categoryCheckNow"),
    checkFailed: t("settings.categoryCheckFailed"),
    checkingOn: t("settings.categoryCheckingOn"),
    checkingOff: t("settings.categoryCheckingOff"),
    deleteCategory: t("settings.categoryDeleteCategory"),
    deleteFailed: t("settings.categoryDeleteFailed"),
    domains: t("settings.categoryDomains"),
    restore: t("settings.categoryRestore"),
    remove: t("settings.categoryRemove"),
    restoreFailed: t("settings.categoryRestoreFailed"),
    removeFailed: t("settings.categoryRemoveFailed"),
    addLabel: t("settings.categoryAddLabel"),
    addPlaceholder: t("settings.categoryAddPlaceholder"),
    add: t("settings.categoryAdd"),
    addFailed: t("settings.categoryAddFailed"),
    resultsByNetwork: t("settings.categoryResultsByNetwork"),
    /** The Block column, only on a category a rule can block. */
    domainColumn: t("settings.categoryDomainColumn"),
    checkupColumn: t("settings.categoryCheckupColumn"),
    blockColumn: t("settings.categoryBlockColumn"),
    blockNote: (category: string) => t("settings.categoryBlockNote", { category }),
    gateway: t("settings.categoryGateway"),
    blockLabel: (domain: string) => t("settings.categoryBlockLabel", { domain }),
    blockFailed: t("settings.categoryBlockFailed"),
    restoreLabel: (domain: string) => t("settings.categoryRestoreLabel", { domain }),
    removeLabel: (domain: string) => t("settings.categoryRemoveLabel", { domain }),
    /** Asked before a domain leaves the list, as a device's × asks on Devices. */
    removeTitle: (domain: string) => t("settings.categoryRemoveTitle", { domain }),
    removeMessage: (domain: { block?: "gateway" | "on" | "off"; source: "seed" | "user" }, category: string) => {
      const seeded = domain.source === "seed";
      if (domain.block === "on") return seeded ? t("settings.categoryRemoveBlockedSeeded", { category }) : t("settings.categoryRemoveBlocked", { category });
      return seeded ? t("settings.categoryRemoveSeeded") : t("settings.categoryRemoveAdded");
    },
    removeConfirm: t("settings.categoryRemoveConfirm"),
    gatewayLabel: (domain: string, category: string) => t("settings.categoryGatewayLabel", { domain, category }),
    /** After a Block switch changes, which changes the gateway, unlike every other save here. */
    blockSaved: (category: string) => t("settings.categoryBlockSaved", { category }),
  },
  resolver: {
    title: t("settings.resolverTitle"),
    dhcp: t("settings.resolverDhcp"),
    unavailable: t("settings.resolverUnavailable"),
    note: t("settings.resolverNote"),
    schedule: t("settings.resolverSchedule"),
    time: t("settings.resolverTime"),
    endpoint: t("settings.resolverEndpoint"),
    placeholder: "https://dns.example.com/dns-query/profile", // not shown: an example address, the same in every language
    save: t("settings.resolverSave"),
    cancel: t("settings.resolverCancel"),
    add: t("settings.resolverAdd"),
    replace: t("settings.resolverReplace"),
    checking: t("settings.resolverChecking"),
    checkingOn: t("settings.resolverCheckingOn"),
    checkingOff: t("settings.resolverCheckingOff"),
    /** Turning checking off clears every category's results, so it asks first. */
    turnOff: {
      title: t("settings.resolverTurnOffTitle"),
      message: t("settings.resolverTurnOffMessage"),
      confirm: t("settings.resolverTurnOffConfirm"),
    },
    remove: t("settings.resolverRemove"),
    removeConfirm: {
      title: t("settings.resolverRemoveConfirmTitle"),
      message: t("settings.resolverRemoveConfirmMessage"),
      confirm: t("settings.resolverRemoveConfirmConfirm"),
    },
    daysFailed: t("settings.resolverDaysFailed"),
    timeFailed: t("settings.resolverTimeFailed"),
    saveFailed: t("settings.resolverSaveFailed"),
    toggleFailed: t("settings.resolverToggleFailed"),
    clearFailed: t("settings.resolverClearFailed"),
  },
  create: {
    title: t("settings.newCategoryTitle"),
    body: t("settings.newCategoryBody"),
    name: t("settings.newCategoryName"),
    nameLabel: t("settings.newCategoryNameLabel"),
    namePlaceholder: t("settings.newCategoryNamePlaceholder"),
    monogram: t("settings.newCategoryMonogram"),
    monogramLabel: t("settings.newCategoryMonogramLabel"),
    monogramPlaceholder: t("settings.newCategoryMonogramPlaceholder"),
    cancel: t("settings.newCategoryCancel"),
    create: t("settings.newCategoryCreate"),
    failed: t("settings.newCategoryFailed"),
  },
});

/** What deleting a custom category says before it goes, where a client asks. */
export function deleteCategoryCopy(category: Pick<UpstreamCategoryRow, "label">, { t }: Words) {
  return {
    title: t("settings.categoryDeleteTitle", { category: category.label }),
    message: t("settings.categoryDeleteMessage"),
    confirm: t("settings.categoryDeleteCategory"),
  };
}
