import type { ApiRequest } from "./api-client";
import type { Rule } from "./rules";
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
export const SCREEN_TIME_PROFILES_MIN_API = "2.3.6";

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

/** Where a group's Screen Time is read; `withPicks` adds Apple's picks, for the picker and FamilyFi Me. */
export function screenTimePath(groupId: string, withPicks = false): string {
  return `/api/v1/groups/${encodeURIComponent(groupId)}/screen-time${withPicks ? "?include=selection" : ""}`;
}

/** The pages a child's Screen Time card opens, as the web's paths. */
export const screenTimeHref = {
  profile: (groupId: string, profileId: string) => `/family/${encodeURIComponent(groupId)}/screen-time/${encodeURIComponent(profileId)}`,
  newProfile: (groupId: string) => `/family/${encodeURIComponent(groupId)}/screen-time/new`,
  alwaysAllowed: (groupId: string) => `/family/${encodeURIComponent(groupId)}/screen-time/always-allowed`,
};

/** A pick as Apple's app picker hands it back: its encoded value and what it counted. */
export type ScreenTimePick = { selection: string; counts: ScreenTimeCounts };

/** Opens Apple's app picker, starting from a pick; null when the parent cancels. Only an iPhone or iPad has one. */
export type PickApps = (title: string, selection: string | null) => Promise<ScreenTimePick | null>;

/** The rules a child's profile can follow: the household's own rules that cover the child. */
export function profileRules<T extends Pick<Rule, "id" | "scope" | "groupIds" | "builtIn">>(groupId: string, rules: T[]): T[] {
  return rules.filter((rule) => !rule.builtIn && rule.scope === "group" && (rule.groupIds ?? []).includes(groupId));
}

/** Whether the child has a device FamilyFi Me can turn apps off on: none paired, Screen Time not allowed, or allowed. */
export type ScreenTimeDevice = "none" | "off" | "on";

export function screenTimeDevice(phones: { clientType: string; protection?: string }[]): ScreenTimeDevice {
  const mine = phones.filter((phone) => phone.clientType === "me");
  if (mine.length === 0) return "none";
  return mine.some((phone) => phone.protection === "on") ? "on" : "off";
}

/** A profile as its page edits it. `pick` is a new pick from Apple's picker, not yet saved. */
export type ProfileDraft = { name: string; mode: ScreenTimeProfileMode; ruleIds: string[]; pick: ScreenTimePick | null };

export function blankProfileDraft(): ProfileDraft {
  return { name: "", mode: "block", ruleIds: [], pick: null };
}

export function profileDraft(profile: ScreenTimeProfile): ProfileDraft {
  return { name: profile.name, mode: profile.mode, ruleIds: [...profile.ruleIds].sort(), pick: null };
}

export function toggleProfileRule(draft: ProfileDraft, ruleId: string): ProfileDraft {
  const ruleIds = draft.ruleIds.includes(ruleId) ? draft.ruleIds.filter((id) => id !== ruleId) : [...draft.ruleIds, ruleId].sort();
  return { ...draft, ruleIds };
}

/** What a draft changes on a saved profile, as the PATCH body; null when nothing. */
export function profileChanges(draft: ProfileDraft, saved: ScreenTimeProfile): Record<string, unknown> | null {
  const body: Record<string, unknown> = {};
  if (draft.name.trim() !== saved.name) body.name = draft.name.trim();
  if (draft.mode !== saved.mode) body.mode = draft.mode;
  if (draft.ruleIds.join() !== [...saved.ruleIds].sort().join()) body.ruleIds = draft.ruleIds;
  if (draft.pick) Object.assign(body, draft.pick);
  return Object.keys(body).length ? body : null;
}

/** The counts a profile's page shows: the new pick's, or the saved one's. */
export function draftCounts(draft: ProfileDraft, saved: ScreenTimeProfile | null): ScreenTimeCounts {
  return draft.pick?.counts ?? saved?.counts ?? { apps: 0, categories: 0, websites: 0 };
}

/** Saves a profile's page: a new profile is created with its pick; a saved one takes what changed. */
export async function saveProfile(request: ApiRequest, groupId: string, draft: ProfileDraft, saved: ScreenTimeProfile | null): Promise<void> {
  const base = `/api/v1/groups/${encodeURIComponent(groupId)}/screen-time/profiles`;
  if (saved) {
    const body = profileChanges(draft, saved);
    if (body) await request(`${base}/${encodeURIComponent(saved.id)}`, { method: "PATCH", body });
    return;
  }
  // The first pick goes with the profile, so a pick the server refuses leaves no profile and moves no rule.
  await request(base, { method: "POST", body: { name: draft.name.trim(), mode: draft.mode, ruleIds: draft.ruleIds, ...draft.pick } });
}

export function deleteProfile(request: ApiRequest, groupId: string, profileId: string): Promise<unknown> {
  return request(`/api/v1/groups/${encodeURIComponent(groupId)}/screen-time/profiles/${encodeURIComponent(profileId)}`, { method: "DELETE" });
}

export function saveAlwaysAllowed(request: ApiRequest, groupId: string, pick: ScreenTimePick): Promise<unknown> {
  return request(`/api/v1/groups/${encodeURIComponent(groupId)}/screen-time/always-allowed`, { method: "PUT", body: pick });
}

/** "On during Homework time", "On during Bedtime and Dinner", or that no rule turns it on. */
export function profileWhen(profile: Pick<ScreenTimeProfile, "ruleIds">, rules: Pick<Rule, "id" | "name">[]): string {
  const names = profile.ruleIds.map((id) => rules.find((rule) => rule.id === id)?.name).filter((name): name is string => Boolean(name));
  if (names.length === 0) return SCREEN_TIME_COPY.noRule;
  return `On during ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}`;
}

export const SCREEN_TIME_COPY = {
  title: "Screen Time",
  line: (name: string) => `Profiles turn apps off on ${name}’s iPhone or iPad while a rule is on, at home and away.`,
  newProfile: "New profile",
  profiles: "Profiles",
  empty: "No profiles yet. A profile is a set of apps to turn off, or the only apps to leave on, while a rule like Bedtime is on.",
  noRule: "No rule turns it on yet",
  notPaired: (name: string) => `Pair FamilyFi Me on ${name}’s iPhone or iPad first. Profiles turn apps off on that device while a rule is on, at home and away.`,
  offTitle: (name: string) => `Screen Time is off on ${name}’s device`,
  offBody: "Allow FamilyFi Me in Screen Time on that device so it can block apps. Profiles do nothing until then.",
  loading: "Loading…",
  loadFailed: "Couldn’t load Screen Time.",
  tryAgain: "Try again",
  /** What reached the child's phone of their routine (`src/lib/routine-status.ts`); approved by Nick, 2026-12-20. */
  routine: {
    applied: (phone: string, rules: string, time: string) => `On ${phone}: ${rules} on since ${time}`,
    pending: (phone: string, time: string, child: string) => `Sent to ${phone} at ${time}. It confirms when ${child} next opens FamilyFi Me.`,
    refusedTitle: (rule: string, phone: string) => `${rule} didn’t start on ${phone}`,
    refusedBody: "Screen Time on that phone turned it down. Choose its apps again; if it still doesn’t start, choose fewer.",
    unmatched: (child: string) => `Doesn’t match ${child}’s phone. Choose apps again.`,
    ownDeviceTitle: (phone: string) => `${phone} isn’t in your Family Sharing`,
    ownDeviceBody: (child: string) =>
      `FamilyFi Me was allowed in Screen Time as ${child}’s own device, so the apps you choose don’t reach it. Add ${child} to Family Sharing as a child, then allow FamilyFi Me again on that phone.`,
    noNotices: (phone: string, child: string) => `Notifications from FamilyFi Me are off on ${phone}. Changes reach it when ${child} opens the app.`,
    stillOn: (lifted: string, on: string, several: boolean) => `${lifted} paused. ${on} ${several ? "are" : "is"} still on.`,
  },
  alwaysAllowed: {
    title: "Always allowed",
    sub: (name: string) => `Screen Time for ${name}`,
    summary: (counts: ScreenTimeCounts | null) => (counts && picked(counts) ? `${countsText(counts)} ${countsTotal(counts) === 1 ? "stays" : "stay"} on whatever is blocked` : NO_APPS_YET),
    note: (name: string) => `These stay on whenever FamilyFi turns apps off on ${name}’s device: during a profile, a rule that blocks internet, or a block.`,
    hint: (name: string) => `The phone and messages apps are good ones to choose, so ${name} can always reach you. FamilyFi Me always stays on.`,
    onApple: (name: string) => `To change them, open Always allowed in FamilyFi on an iPhone or iPad. Apple shows ${name}’s apps only there.`,
    chooseOnApple: (name: string) => `To choose them, open Always allowed in FamilyFi on an iPhone or iPad. Apple shows ${name}’s apps only there.`,
    saved: "Always allowed apps saved.",
  },
  profile: {
    sub: (name: string) => `Screen Time profile for ${name}`,
    newTitle: "New profile",
    save: "Save",
    create: "Create profile",
    unsaved: "Unsaved changes",
    name: { title: "Name", note: (name: string) => `${name} sees this name when the profile is on.`, label: "Name", placeholder: "Homework" },
    mode: {
      title: "What it does",
      block: "Block chosen apps",
      allowOnly: "Allow only chosen apps",
      blockNote: "The apps, categories and websites you choose are off while this profile is on. Everything else stays on.",
      allowOnlyNote: "Only the apps, categories and websites you choose stay on while this profile is on. Everything else is off.",
    },
    apps: {
      title: "Apps and websites",
      noteApple: (name: string) => `Chosen in Apple’s own list of the apps on ${name}’s devices.`,
      noteElsewhere: (name: string) => `Apple shows ${name}’s apps only on an iPhone or iPad, so this page shows a count.`,
      choose: "Choose apps",
      change: "Change apps",
      noneTitle: NO_APPS_YET,
      noneApple: "This profile does nothing until you choose its apps.",
      noneElsewhere: "Open this profile in FamilyFi on an iPhone or iPad to choose its apps. Until then it does nothing.",
      noneNew: "Create the profile, then open it in FamilyFi on an iPhone or iPad to choose its apps. Until then it does nothing.",
      elsewhere: "To change them, open this profile in FamilyFi on an iPhone or iPad.",
      pickerTitle: (profile: string) => (profile ? `Apps for ${profile}` : "Choose apps"),
    },
    when: {
      title: "When it’s on",
      note: (name: string) => `While a rule you choose is on for ${name}, this profile is on too, at home and away. A rule follows one profile for ${name}.`,
      none: (name: string) => `No rule covers ${name} yet. Add a rule for them, then choose it here.`,
      onOther: (profile: string) => `On the ${profile} profile`,
    },
    quiet: (name: string) => `Nothing changes on your gateway. ${name}’s device picks this up the next time it reaches FamilyFi.`,
    delete: "Delete profile…",
    nameNeeded: "Give the profile a name.",
    saveFailed: "Couldn’t save the profile.",
    notFoundTitle: "Profile not found",
    notFoundLine: "It may have been deleted.",
  },
} as const;

function countsTotal(counts: ScreenTimeCounts): number {
  return counts.apps + counts.categories + counts.websites;
}

/** Asking before a profile is deleted: what stops, then what stays. */
export function deleteProfileConfirm(profile: Pick<ScreenTimeProfile, "name" | "ruleIds">, childName: string, rules: Pick<Rule, "id" | "name">[]) {
  const names = profile.ruleIds.map((id) => rules.find((rule) => rule.id === id)?.name).filter(Boolean);
  const during = names.length === 1 ? ` during ${names[0]}` : "";
  return {
    title: `Delete “${profile.name}”?`,
    message: `${childName}’s device stops turning these apps off${during}.${names.length === 0 ? "" : ` ${names.length === 1 ? "The rule stays and still blocks" : "Its rules stay and still block"} at home.`}`,
    confirmLabel: "Delete profile",
    destructive: true,
  };
}
