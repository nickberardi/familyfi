/**
 * Loading and changing DNS categories and the household resolver, as every client does. These are
 * reporting only, but for a category's domains whose Block switch is on, which reach the gateway
 * through the rules blocking it. All go straight to the API rather than through the household store, and a
 * failure rejects with the server's message.
 */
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

export const CATEGORIES_COPY = {
  title: "Categories",
  subtitle: "Domain lists checked against your resolver",
  newCategory: "New category",
  stance:
    "Domain-list categories, checked against the household’s own DNS resolver. Reporting only — FamilyFi never creates a policy from these. The switch only turns checking on or off, it never blocks or unblocks anything.",
  count: (count: number) => `${count} categories`,
  checkAll: "Check all now",
  checkingLabel: (label: string) => `Checking ${label}`,
  checkingTitle: "Only turns checking on or off — never blocks or unblocks anything",
  rowDetail: (domains: number, detail: string) => `${domains} domains · ${detail}`,
  loadFailed: "Could not load categories.",
  toggleFailed: "Could not change checking.",
  sweepFailed: "Could not run the checks.",
  detail: {
    back: "Categories",
    title: "Category",
    notFoundTitle: "Category not found",
    notFoundLine: "This category was deleted, or the link is out of date.",
    retry: "Try again",
    loading: "Loading…",
    loadFailed: "Could not load this category.",
    checkNow: "Check now",
    checkFailed: "Could not check the category.",
    checkingOn: "On",
    checkingOff: "Off",
    deleteCategory: "Delete category",
    deleteFailed: "Could not delete the category.",
    domains: "Domains",
    restore: "Restore",
    remove: "Remove",
    restoreFailed: "Could not restore the domain.",
    removeFailed: "Could not remove the domain.",
    addLabel: "Add a domain",
    addPlaceholder: "Add a domain, e.g. example.com",
    add: "Add",
    addFailed: "Could not add the domain.",
    resultsByNetwork: "Results by network",
    /** The Block column, only on a category a rule can block. */
    domainColumn: "Domain",
    checkupColumn: "Checkup",
    blockColumn: "Block",
    blockNote: (label: string) =>
      `Your gateway’s ${label} category already blocks the ones marked Gateway. For a website it misses, switch Block on and every rule that blocks ${label} blocks it too.`,
    gateway: "Gateway",
    blockLabel: (domain: string) => `Block ${domain}`,
    blockFailed: "Could not change the Block switch.",
    removeLabel: (domain: string) => `Remove ${domain}`,
    /** Asked before a domain leaves the list, as a device's × asks on Devices. */
    removeTitle: (domain: string) => `Remove ${domain}?`,
    removeMessage: (domain: { block?: "gateway" | "on" | "off"; source: "seed" | "user" }, label: string) =>
      domain.block === "on"
        ? `Rules that block ${label} stop blocking it, and Checkup stops looking it up${domain.source === "seed" ? " until you restore it" : ""}.`
        : domain.source === "seed"
          ? "Checkup stops looking it up until you restore it."
          : "Checkup stops looking it up.",
    removeConfirm: "Remove domain",
    gatewayLabel: (domain: string, label: string) => `${domain}: your gateway’s ${label} category has it`,
    /** After a Block switch changes, which changes the gateway, unlike every other save here. */
    blockSaved: (label: string) => `Saved. Every rule that blocks ${label} picks this up at the next sync.`,
  },
  resolver: {
    title: "DNS resolver",
    dhcp: "Using DNS servers assigned by UniFi DHCP.",
    unavailable: "Resolver information is unavailable.",
    note: "Checks run from the FamilyFi host. A device on another VLAN may get a different answer. Turning checking off clears earlier results. Check now stays available.",
    schedule: "Check schedule",
    time: "Check time",
    endpoint: "DNS-over-HTTPS endpoint",
    placeholder: "https://dns.example.com/dns-query/profile",
    save: "Save",
    cancel: "Cancel",
    add: "Add DoH override",
    replace: "Replace DoH override",
    checking: "Checking",
    checkingOn: "On",
    checkingOff: "Off",
    /** Turning checking off clears every category's results, so it asks first. */
    turnOff: {
      title: "Turn off checking?",
      message: "Earlier results for every category are cleared. Check now stays available.",
      confirm: "Turn off checking",
    },
    remove: "Remove",
    removeConfirm: {
      title: "Remove the DoH override?",
      message: "Checks go back to the DNS servers your gateway hands out, and earlier results are cleared.",
      confirm: "Remove override",
    },
    daysFailed: "Could not change the check days.",
    timeFailed: "Could not change the check time.",
    saveFailed: "Could not save the endpoint.",
    toggleFailed: "Could not change checking.",
    clearFailed: "Could not clear the endpoint.",
  },
  create: {
    title: "New category",
    body: "A domain list checked against DNS — reporting only, add domains afterward.",
    name: "Name",
    nameLabel: "Category name",
    namePlaceholder: "e.g. Gambling",
    monogram: "Monogram — up to 4 characters, e.g. GA, HW",
    monogramLabel: "Monogram",
    monogramPlaceholder: "e.g. GA",
    cancel: "Cancel",
    create: "Create category",
    failed: "Could not create the category.",
  },
} as const;

/** What deleting a custom category says before it goes, where a client asks. */
export function deleteCategoryCopy(category: Pick<UpstreamCategoryRow, "label">) {
  return {
    title: `Delete ${category.label}?`,
    message: "Its domains and check results are removed. Nothing is blocked or unblocked.",
    confirm: "Delete category",
  } as const;
}
