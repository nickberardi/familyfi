import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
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

/** "6 apps, 2 categories and 1 website"; the empty string for a pick that holds nothing. */
export function countsText(counts: ScreenTimeCounts, words: Words): string {
  const { t } = words;
  const parts = [
    counts.apps ? t("child.pickApps", { count: counts.apps }) : "",
    counts.categories ? t("child.pickCategories", { count: counts.categories }) : "",
    counts.websites ? t("child.pickWebsites", { count: counts.websites }) : "",
  ].filter(Boolean);
  return listText(parts, words);
}

export function noAppsYet({ t }: Words): string {
  return t("child.pickNone");
}

/** A profile's first line on the card: "Blocks 6 apps and 2 categories", "Allows only 4 apps". */
export function profileSummary(profile: Pick<ScreenTimeProfile, "mode" | "counts">, words: Words): string {
  if (!picked(profile.counts)) return noAppsYet(words);
  const summary = { picked: countsText(profile.counts, words) };
  return profile.mode === "block" ? words.t("child.profileBlocks", summary) : words.t("child.profileAllowsOnly", summary);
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

/** The names of the rules a profile follows, in its own order; one the household no longer has is left out. */
function ruleNames(profile: Pick<ScreenTimeProfile, "ruleIds">, rules: Pick<Rule, "id" | "name">[]): string[] {
  return profile.ruleIds.map((id) => rules.find((rule) => rule.id === id)?.name).filter((name): name is string => Boolean(name));
}

/** "On during Homework time", "On during Bedtime and Dinner", or that no rule turns it on. */
export function profileWhen(profile: Pick<ScreenTimeProfile, "ruleIds">, rules: Pick<Rule, "id" | "name">[], words: Words): string {
  const names = ruleNames(profile, rules);
  return names.length === 0 ? words.t("child.profileNoRule") : words.t("child.profileOnDuring", { rules: listText(names, words) });
}

export function screenTimeCopy(words: Words) {
  const { t } = words;
  return {
    title: t("child.screenTimeTitle"),
    line: (name: string) => t("child.screenTimeLine", { name }),
    newProfile: t("child.screenTimeNew"),
    profiles: t("child.screenTimeProfiles"),
    empty: t("child.screenTimeEmpty"),
    noRule: t("child.profileNoRule"),
    notPaired: (name: string) => t("child.screenTimeNotPaired", { name }),
    offTitle: (name: string) => t("child.screenTimeOff", { name }),
    offBody: t("child.screenTimeOffBody"),
    loading: t("child.screenTimeLoading"),
    loadFailed: t("child.screenTimeLoadFailed"),
    tryAgain: t("child.tryAgain"),
    alwaysAllowed: {
      title: t("child.alwaysAllowedTitle"),
      sub: (name: string) => t("child.alwaysAllowedSub", { name }),
      summary: (counts: ScreenTimeCounts | null) =>
        counts && picked(counts) ? t("child.alwaysAllowedStays", { count: countsTotal(counts), picked: countsText(counts, words) }) : noAppsYet(words),
      note: (name: string) => t("child.alwaysAllowedNote", { name }),
      hint: (name: string) => t("child.alwaysAllowedHint", { name }),
      onApple: (name: string) => t("child.alwaysAllowedChange", { name }),
      chooseOnApple: (name: string) => t("child.alwaysAllowedChoose", { name }),
      saved: t("child.alwaysAllowedSaved"),
    },
    profile: {
      sub: (name: string) => t("child.profileSub", { name }),
      newTitle: t("child.profileNewTitle"),
      save: t("child.profileSave"),
      create: t("child.profileCreate"),
      unsaved: t("child.profileUnsaved"),
      name: { title: t("child.profileName"), note: (name: string) => t("child.profileNameNote", { name }), label: t("child.profileName"), placeholder: t("child.profileNameExample") },
      mode: {
        title: t("child.profileMode"),
        block: t("child.profileModeBlock"),
        allowOnly: t("child.profileModeAllowOnly"),
        blockNote: t("child.profileModeBlockNote"),
        allowOnlyNote: t("child.profileModeAllowOnlyNote"),
      },
      apps: {
        title: t("child.profileApps"),
        noteApple: (name: string) => t("child.profileAppsApple", { name }),
        noteElsewhere: (name: string) => t("child.profileAppsElsewhere", { name }),
        choose: t("child.profileAppsChoose"),
        change: t("child.profileAppsChange"),
        noneTitle: noAppsYet(words),
        noneApple: t("child.profileAppsNoneApple"),
        noneElsewhere: t("child.profileAppsNoneElsewhere"),
        noneNew: t("child.profileAppsNoneNew"),
        elsewhere: t("child.profileAppsChangeElsewhere"),
        pickerTitle: (profile: string) => (profile ? t("child.profilePickerFor", { profile }) : t("child.profileAppsChoose")),
      },
      when: {
        title: t("child.profileWhen"),
        note: (name: string) => t("child.profileWhenNote", { name }),
        none: (name: string) => t("child.profileWhenNone", { name }),
        onOther: (profile: string) => t("child.profileOnOther", { profile }),
      },
      quiet: (name: string) => t("child.profileQuiet", { name }),
      delete: t("child.profileDelete"),
      nameNeeded: t("child.profileNameNeeded"),
      saveFailed: t("child.profileSaveFailed"),
      notFoundTitle: t("child.profileNotFound"),
      notFoundLine: t("child.profileNotFoundLine"),
    },
  } as const;
}

function countsTotal(counts: ScreenTimeCounts): number {
  return counts.apps + counts.categories + counts.websites;
}

/** Asking before a profile is deleted: what stops, then what stays. */
export function deleteProfileConfirm(profile: Pick<ScreenTimeProfile, "name" | "ruleIds">, childName: string, rules: Pick<Rule, "id" | "name">[], { t }: Words) {
  const [rule, ...more] = ruleNames(profile, rules);
  const name = childName;
  return {
    title: t("child.profileDeleteTitle", { profile: profile.name }),
    message: !rule ? t("child.profileDeleteNoRules", { name }) : more.length ? t("child.profileDeleteRules", { name }) : t("child.profileDeleteOneRule", { name, rule }),
    confirmLabel: t("child.profileDeleteConfirm"),
    destructive: true,
  };
}
