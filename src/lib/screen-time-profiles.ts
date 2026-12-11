import { compareSemver, parseSemver } from "./semver";

/*
 * Screen Time profiles (Apple devices): a parent's picks of apps for one child, each on while a rule
 * that follows it is on, and the apps that always stay on. Shared by the server, the web and both apps.
 */

export type ScreenTimeProfileMode = "block" | "allowOnly";

/** How much a pick holds. Apple hides which apps they are, so this is all the web and Android show. */
export type ScreenTimeCounts = { apps: number; categories: number; websites: number };

export type ScreenTimeProfile = {
  id: string;
  name: string;
  mode: ScreenTimeProfileMode;
  counts: ScreenTimeCounts;
  /** The rules this profile follows for the child. */
  ruleIds: string[];
  /** Apple's encoded pick, only with `?include=selection`; null until a parent picks. */
  selection?: string | null;
};

export type ScreenTimeAlwaysAllowed = { counts: ScreenTimeCounts; selection?: string };

export type ScreenTime = { profiles: ScreenTimeProfile[]; alwaysAllowed: ScreenTimeAlwaysAllowed | null };

/** The first server whose API has Screen Time profiles. */
export const SCREEN_TIME_PROFILES_MIN_API = "2.3.5";

/** Whether a server, by the `apiVersion` its `/health` reports, has Screen Time profiles. */
export function supportsScreenTimeProfiles(apiVersion: string | null | undefined): boolean {
  const server = parseSemver(apiVersion ?? "");
  return Boolean(server) && compareSemver(server!, parseSemver(SCREEN_TIME_PROFILES_MIN_API)!) >= 0;
}

export const MAX_PROFILE_NAME = 30;
export const MAX_PROFILES_PER_GROUP = 12;
/** Apple's encoded pick, as base64 characters. */
export const MAX_SELECTION_CHARS = 262_144;
export const MAX_PICK_COUNT = 10_000;

/** Whether a pick holds anything: a profile with none does nothing. */
export function picked(counts: ScreenTimeCounts): boolean {
  return counts.apps + counts.categories + counts.websites > 0;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "6 apps, 2 categories and 1 website"; the empty string for a pick that holds nothing. */
export function countsText(counts: ScreenTimeCounts): string {
  const parts = [
    counts.apps ? plural(counts.apps, "app", "apps") : "",
    counts.categories ? plural(counts.categories, "category", "categories") : "",
    counts.websites ? plural(counts.websites, "website", "websites") : "",
  ].filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export const NO_APPS_YET = "No apps chosen yet";

/** A profile's first line on the card: "Blocks 6 apps and 2 categories", "Allows only 4 apps". */
export function profileSummary(profile: Pick<ScreenTimeProfile, "mode" | "counts">): string {
  if (!picked(profile.counts)) return NO_APPS_YET;
  return `${profile.mode === "block" ? "Blocks" : "Allows only"} ${countsText(profile.counts)}`;
}
