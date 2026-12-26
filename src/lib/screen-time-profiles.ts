import type { ApiRequest } from "./api-client";
import type { RoutineSettings } from "./routine-pattern";
import { normalizeDomain, type Rule } from "./rules";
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
  /** What else changes on the child's device while the profile is on; `{}` when nothing. Servers before settings leave it out. */
  settings?: RoutineSettings;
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
/** Apple's most websites for its web filter's "only these". */
export const MAX_PROFILE_WEBSITES = 50;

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

/**
 * Where a profile's settings change, for its page's note: the child's one FamilyFi Me phone by its own
 * name ("Sam’s iPhone"), else "Sam’s device", or with two or more, "Sam’s devices". `phones`: the
 * names of the child's FamilyFi Me iPhones and iPads, as their Screen Time card finds them
 * (`childPhonesOf`), counting those that have told their Screen Time permission (Android never does).
 */
export function settingsDevice(child: string, phones: readonly string[]): string {
  const words = SCREEN_TIME_COPY.profile.settings;
  if (phones.length === 1) return phones[0]!;
  return phones.length ? words.childDevices(child) : words.childDevice(child);
}

/** A profile as its page edits it. `pick` is a new pick from Apple's picker, not yet saved. */
export type ProfileDraft = { name: string; mode: ScreenTimeProfileMode; ruleIds: string[]; pick: ScreenTimePick | null; settings: RoutineSettings };

export function blankProfileDraft(): ProfileDraft {
  return { name: "", mode: "block", ruleIds: [], pick: null, settings: {} };
}

export function profileDraft(profile: ScreenTimeProfile): ProfileDraft {
  return { name: profile.name, mode: profile.mode, ruleIds: [...profile.ruleIds].sort(), pick: null, settings: copySettings(profile.settings ?? {}) };
}

export function toggleProfileRule(draft: ProfileDraft, ruleId: string): ProfileDraft {
  const ruleIds = draft.ruleIds.includes(ruleId) ? draft.ruleIds.filter((id) => id !== ruleId) : [...draft.ruleIds, ruleId].sort();
  return { ...draft, ruleIds };
}

/** The settings a profile switches on or off, in the order its page shows them. */
export const PROFILE_SETTINGS = ["denyAppInstallation", "denyMultiplayerGaming", "denyAddingFriends", "denySiri"] as const;
export type ProfileSetting = (typeof PROFILE_SETTINGS)[number];

/** What the web filter does while the profile is on: nothing, Apple's adult filter, or only the profile's websites. */
export type WebFilterChoice = "off" | "adult" | "only";

function copySettings(settings: RoutineSettings): RoutineSettings {
  const { webFilter, ...flags } = settings;
  return { ...flags, ...(webFilter ? { webFilter: webFilter.kind === "only" ? { kind: "only", domains: [...webFilter.domains] } : { kind: webFilter.kind } } : {}) };
}

/** A setting on or off. Off leaves it out: a setting is `true` or absent. */
export function toggleProfileSetting(draft: ProfileDraft, setting: ProfileSetting): ProfileDraft {
  const { [setting]: on, ...rest } = draft.settings;
  return { ...draft, settings: on ? rest : { ...draft.settings, [setting]: true } };
}

export function webFilterChoice(settings: RoutineSettings): WebFilterChoice {
  return settings.webFilter?.kind ?? "off";
}

/** Chooses the web filter. "Only these" starts with no websites; leaving it drops them. */
export function setProfileWebFilter(draft: ProfileDraft, choice: WebFilterChoice): ProfileDraft {
  if (webFilterChoice(draft.settings) === choice) return draft;
  const { webFilter: _left, ...rest } = draft.settings;
  const settings: RoutineSettings = choice === "off" ? rest : { ...rest, webFilter: choice === "adult" ? { kind: "adult" } : { kind: "only", domains: [] } };
  return { ...draft, settings };
}

/** The websites "Only these" opens; none for any other choice. */
export function profileWebsites(settings: RoutineSettings): string[] {
  return settings.webFilter?.kind === "only" ? settings.webFilter.domains : [];
}

function withWebsites(draft: ProfileDraft, domains: string[]): ProfileDraft {
  return { ...draft, settings: { ...draft.settings, webFilter: { kind: "only", domains } } };
}

/** Adds a typed website to "Only these", normalised as a website rule's are; an error when it is not one, or one too many. */
export function addProfileWebsite(draft: ProfileDraft, raw: string): { draft: ProfileDraft; error?: string } {
  const domain = normalizeDomain(raw);
  if (!domain) return { draft, error: `“${raw.trim()}” is not a website domain.` };
  const websites = profileWebsites(draft.settings);
  if (websites.includes(domain)) return { draft };
  if (websites.length >= MAX_PROFILE_WEBSITES) return { draft, error: SCREEN_TIME_COPY.profile.websites.tooMany };
  return { draft: withWebsites(draft, [...websites, domain]) };
}

export function removeProfileWebsite(draft: ProfileDraft, domain: string): ProfileDraft {
  return withWebsites(draft, profileWebsites(draft.settings).filter((item) => item !== domain));
}

/** Why a draft's settings can't be saved, or null: "Only these" needs a website. */
export function profileSettingsProblem(settings: RoutineSettings): string | null {
  return settings.webFilter?.kind === "only" && settings.webFilter.domains.length === 0 ? SCREEN_TIME_COPY.profile.websites.needed : null;
}

function settingsKey(settings: RoutineSettings): string {
  return JSON.stringify([...PROFILE_SETTINGS.map((setting) => Boolean(settings[setting])), webFilterChoice(settings), [...profileWebsites(settings)].sort()]);
}

/** What a draft changes on a saved profile, as the PATCH body; null when nothing. Settings go whole. */
export function profileChanges(draft: ProfileDraft, saved: ScreenTimeProfile): Record<string, unknown> | null {
  const body: Record<string, unknown> = {};
  if (draft.name.trim() !== saved.name) body.name = draft.name.trim();
  if (draft.mode !== saved.mode) body.mode = draft.mode;
  if (draft.ruleIds.join() !== [...saved.ruleIds].sort().join()) body.ruleIds = draft.ruleIds;
  if (draft.pick) Object.assign(body, draft.pick);
  if (settingsKey(draft.settings) !== settingsKey(saved.settings ?? {})) body.settings = draft.settings;
  return Object.keys(body).length ? body : null;
}

/** The counts a profile's page shows: the new pick's, or the saved one's. */
export function draftCounts(draft: ProfileDraft, saved: ScreenTimeProfile | null): ScreenTimeCounts {
  return draft.pick?.counts ?? saved?.counts ?? { apps: 0, categories: 0, websites: 0 };
}

/** Saves a profile's page: a new profile is created with its pick; a saved one takes what changed. */
export async function saveProfile(request: ApiRequest, groupId: string, draft: ProfileDraft, saved: ScreenTimeProfile | null): Promise<void> {
  const problem = profileSettingsProblem(draft.settings);
  if (problem) throw new Error(problem);
  const base = `/api/v1/groups/${encodeURIComponent(groupId)}/screen-time/profiles`;
  if (saved) {
    const body = profileChanges(draft, saved);
    if (body) await request(`${base}/${encodeURIComponent(saved.id)}`, { method: "PATCH", body });
    return;
  }
  // The first pick goes with the profile, so a pick the server refuses leaves no profile and moves no rule.
  // Settings go only when there are some, so a profile with none saves on a server from before them.
  const settings = Object.keys(draft.settings).length ? { settings: draft.settings } : null;
  await request(base, { method: "POST", body: { name: draft.name.trim(), mode: draft.mode, ruleIds: draft.ruleIds, ...draft.pick, ...settings } });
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
    /** `when`: "at 4:29 PM", "yesterday at 4:29 PM". This and `alertsOff` approved by Nick, 2026-12-25. */
    noNotices: (phone: string, when: string, child: string) =>
      `Notifications from FamilyFi Me are off on ${phone}. It last got the rules ${when}, and gets changes when ${child} opens the app.`,
    alertsOff: (phone: string, when: string, child: string) => `Alerts are off in Settings. ${phone} last got the rules ${when}, and gets changes when ${child} opens FamilyFi Me.`,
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
    /** Settings while the profile is on, and its web filter; approved by Nick, 2026-12-20. */
    settings: {
      title: "While it’s on",
      /** `device`: `settingsDevice`. */
      note: (device: string, profile: string) => `These also change on ${device} while ${profile || "this profile"} is on, and go back when it ends.`,
      /** No FamilyFi Me phone paired, and two or more. */
      childDevice: (child: string) => `${child}’s device`,
      childDevices: (child: string) => `${child}’s devices`,
      blocked: "Blocked",
      allowed: "Allowed",
      denyAppInstallation: { label: "Installing apps", note: "New apps can’t be installed." },
      denyMultiplayerGaming: { label: "Multiplayer games", note: "Game Center games with other players are off." },
      denyAddingFriends: { label: "Adding friends", note: "New Game Center friends can’t be added." },
      denySiri: { label: "Siri", note: "Siri is off." },
    },
    websites: {
      title: "Websites",
      note: (profile: string) => `Safari and apps that show the web follow this while ${profile || "this profile"} is on.`,
      off: "Off",
      adult: "Limit adult sites",
      only: "Only these",
      onlyNote: "Only the websites below open. Everything else is off.",
      label: "Add a website",
      placeholder: "example.com",
      add: "Add",
      remove: (domain: string) => `Remove ${domain}`,
      hint: "Type the address without https://. A website covers its pages and its subdomains.",
      /** The website rule's words. */
      needed: "Add at least one website.",
      tooMany: `A profile can have up to ${MAX_PROFILE_WEBSITES} websites. Remove one to add another.`,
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
