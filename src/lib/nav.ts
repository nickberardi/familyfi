import type { PlainKey, Words } from "@/i18n/words";
import { unassignedBadgeCount } from "./device-list";
import type { IconName } from "./icons";
import { familyNeedsDevices, syncFailed } from "./sync-copy";
import type { Device, SyncStatus } from "./types";

export type NavItem = {
  href: string;
  /** Its entry in the language files. */
  label: PlainKey;
  icon: IconName;
  /** A page only the web has: Pair Agent and the API reference. */
  webOnly?: true;
};
export type NavGroupId = "household" | "network" | "pairing" | "system";
export type NavGroup = { id: NavGroupId; title: PlainKey; items: readonly NavItem[] };

/** FamilyFi's source, where the navigation's footer stars the project and reports an issue. */
export const SOURCE_URL = "https://github.com/nickberardi/familyfi";

/**
 * The line at the foot of the navigation, on the web's rail and the app's More and sidebar: the
 * version, then links to star the project and to report an issue on GitHub.
 */
export function navFooterCopy({ t }: Words) {
  return {
    star: t("shell.starUs"),
    report: t("shell.reportIssue"),
    reportUrl: `${SOURCE_URL}/issues/new`,
  } as const;
}

/**
 * Every destination, in the groups the web's navigation lists them. The native app shows the ones
 * that are not its tabs under More, in the same groups, with a group of its own for the device's
 * own pages (Alerts, Watch, Connection…) between Pairing and System.
 */
export const NAV: readonly NavGroup[] = [
  {
    id: "household",
    title: "shell.navHousehold",
    items: [
      { href: "/family", label: "shell.navFamily", icon: "users-three" },
      { href: "/things", label: "shell.navThings", icon: "house-line" },
    ],
  },
  {
    id: "network",
    title: "shell.navNetwork",
    items: [
      { href: "/devices", label: "shell.navDevices", icon: "device-mobile" },
      { href: "/rules", label: "shell.navRules", icon: "list-checks" },
      { href: "/categories", label: "shell.navCategories", icon: "squares-four" },
      { href: "/checkup", label: "shell.navCheckup", icon: "shield-check" },
    ],
  },
  {
    id: "pairing",
    title: "shell.navPairing",
    items: [
      { href: "/pair", label: "shell.navPairDevice", icon: "qr-code" },
      // The app has no Pair Agent: agents connect from the web app at home, and its Pair Device lists them.
      { href: "/pair-agent", label: "shell.navPairAgent", icon: "robot", webOnly: true },
      { href: "/pair-me", label: "shell.navPairMe", icon: "user-plus" },
    ],
  },
  {
    id: "system",
    title: "shell.navSystem",
    items: [
      { href: "/sync", label: "shell.navSync", icon: "arrows-clockwise" },
      { href: "/settings", label: "shell.navSettings", icon: "gear" },
      { href: "/diagnostics", label: "shell.navDiagnostics", icon: "gauge" },
      { href: "/reference", label: "shell.navApi", icon: "code", webOnly: true },
    ],
  },
];

/**
 * Setup, which leads the navigation (the Household group on the web, the first tab in the app) only
 * while the household has steps left, and is the page FamilyFi opens on then. It is not in `NAV`, so
 * the app's More never lists it. `/setup` is first-time setup, before the household has a gateway.
 */
export const SETUP_NAV_ITEM: NavItem = { href: "/finish-setup", label: "shell.navSetup", icon: "flag-checkered" };

/** What the navigation counts beside its destinations. */
export type NavCounts = {
  /** Unassigned devices on a managed network. */
  unassignedCount: number;
  /** Family members whose rules wait for a device. */
  familyNeedsDevices: number;
  syncFailed: boolean;
  /** Open problems the network checkup found. */
  checkupProblems: number;
  /** Setup's steps left; Setup is in the navigation only while there are any. */
  setupSteps?: number;
};

export function navCounts(
  devices: Pick<Device, "assignment" | "inScope">[],
  sync: Pick<SyncStatus, "lastRun" | "connectionStatus" | "failingCount" | "issues" | "checkupProblems"> | null | undefined,
): NavCounts {
  return {
    unassignedCount: unassignedBadgeCount(devices),
    familyNeedsDevices: familyNeedsDevices(sync),
    syncFailed: syncFailed(sync),
    checkupProblems: sync?.checkupProblems ?? 0,
  };
}

/** The count beside a destination: devices waiting, family members without a device, Checkup's open problems, a failed sync. */
export function navBadge(href: string, counts: NavCounts): number {
  if (href === SETUP_NAV_ITEM.href) return counts.setupSteps ?? 0;
  if (href === "/devices") return counts.unassignedCount;
  if (href === "/family") return counts.familyNeedsDevices;
  if (href === "/checkup") return counts.checkupProblems;
  return href === "/sync" && counts.syncFailed ? 1 : 0;
}

/** A badge's tone: a family member without a device and Checkup's problems are never urgent. */
export function navBadgeTone(href: string): "paused" | "danger" {
  return href === "/family" || href === "/checkup" || href === SETUP_NAV_ITEM.href ? "paused" : "danger";
}

/**
 * A group's badges as one: their total, urgent when any urgent one counts. `skip` leaves out
 * destinations badged somewhere else, as the app's Devices tab is.
 */
export function navGroupBadge(id: NavGroupId, counts: NavCounts, skip: readonly string[] = []): { total: number; tone: "paused" | "danger" } {
  const items = navItems(id, counts).filter((item) => !skip.includes(item.href));
  const total = items.reduce((sum, item) => sum + navBadge(item.href, counts), 0);
  const urgent = items.some((item) => navBadgeTone(item.href) === "danger" && navBadge(item.href, counts) > 0);
  return { total, tone: urgent ? "danger" : "paused" };
}

/**
 * The ids of the collapsed navigation groups a browser stored. It used to store their titles
 * ("Household"), which are the ids in another case.
 */
export function collapsedNavGroups(raw: string): string[] {
  try {
    const stored: unknown = JSON.parse(raw);
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").map((id) => id.toLowerCase()) : [];
  } catch {
    return [];
  }
}

/** A group's destinations as the navigation lists them: Household leads with Setup while it has steps left. */
export function navItems(id: NavGroupId, counts: Pick<NavCounts, "setupSteps">): readonly NavItem[] {
  const items = NAV.find((group) => group.id === id)?.items ?? [];
  return id === "household" && (counts.setupSteps ?? 0) > 0 ? [SETUP_NAV_ITEM, ...items] : items;
}
