import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { API_VERSION } from "@/lib/api-compat";
import {
  noAppsYet,
  screenTimeCopy,
  blankProfileDraft,
  countsText,
  deleteProfileConfirm,
  picked,
  profileChanges,
  profileDraft,
  profileRules,
  profileSummary,
  profileWhen,
  saveProfile,
  screenTimeDevice,
  supportsScreenTimeProfiles,
  toggleProfileRule,
  type ScreenTimeProfile,
} from "@/lib/screen-time-profiles";

const NO_APPS_YET = noAppsYet(ENGLISH);
const SCREEN_TIME_COPY = screenTimeCopy(ENGLISH);

const homework: ScreenTimeProfile = { id: "p1", name: "Homework", mode: "block", counts: { apps: 6, categories: 0, websites: 0 }, ruleIds: ["r2", "r1"] };
const rules = [
  { id: "r1", name: "Homework time" },
  { id: "r2", name: "Dinner" },
];

describe("Screen Time profiles", () => {
  it("says how much a pick holds, leaving out what it has none of", () => {
    expect(countsText({ apps: 6, categories: 2, websites: 1 }, ENGLISH)).toBe("6 apps, 2 categories and 1 website");
    expect(countsText({ apps: 1, categories: 1, websites: 0 }, ENGLISH)).toBe("1 app and 1 category");
    expect(countsText({ apps: 0, categories: 0, websites: 3 }, ENGLISH)).toBe("3 websites");
    expect(countsText({ apps: 0, categories: 0, websites: 0 }, ENGLISH)).toBe("");
  });

  it("summarises a profile by what it does, or says it has no apps yet", () => {
    expect(profileSummary({ mode: "block", counts: { apps: 6, categories: 2, websites: 0 } }, ENGLISH)).toBe("Blocks 6 apps and 2 categories");
    expect(profileSummary({ mode: "allowOnly", counts: { apps: 4, categories: 0, websites: 0 } }, ENGLISH)).toBe("Allows only 4 apps");
    expect(profileSummary({ mode: "block", counts: { apps: 0, categories: 0, websites: 0 } }, ENGLISH)).toBe(NO_APPS_YET);
    expect(picked({ apps: 0, categories: 0, websites: 1 })).toBe(true);
  });

  it("is there from this contract on, and not on a server that does not say its version", () => {
    expect(supportsScreenTimeProfiles(API_VERSION)).toBe(true);
    expect(supportsScreenTimeProfiles("2.3.5")).toBe(false);
    expect(supportsScreenTimeProfiles("2.2.7")).toBe(false);
    expect(supportsScreenTimeProfiles(undefined)).toBe(false);
  });

  it("offers only the household's own rules that cover the child", () => {
    const all = [
      { id: "a", scope: "group" as const, groupIds: ["kid"], builtIn: null },
      { id: "b", scope: "group" as const, groupIds: ["other"], builtIn: null },
      { id: "c", scope: "network" as const, groupIds: [], builtIn: null },
      { id: "d", scope: "group" as const, groupIds: ["kid"], builtIn: "internet" as const },
    ];
    expect(profileRules("kid", all as never).map((rule) => rule.id)).toEqual(["a"]);
  });

  it("reads the child's device: none paired, Screen Time off, or on", () => {
    expect(screenTimeDevice([{ clientType: "app" }])).toBe("none");
    expect(screenTimeDevice([{ clientType: "me", protection: "notAllowed" }, { clientType: "me" }])).toBe("off");
    expect(screenTimeDevice([{ clientType: "me", protection: "notAllowed" }, { clientType: "me", protection: "on" }])).toBe("on");
  });

  it("says when a profile is on, by its rules' names", () => {
    expect(profileWhen(homework, rules, ENGLISH)).toBe("On during Dinner and Homework time");
    expect(profileWhen({ ruleIds: ["r1"] }, rules, ENGLISH)).toBe("On during Homework time");
    expect(profileWhen({ ruleIds: [] }, rules, ENGLISH)).toBe(SCREEN_TIME_COPY.noRule);
  });

  it("sends only what a draft changes, and nothing when it changes nothing", () => {
    const draft = profileDraft(homework);
    expect(profileChanges(draft, homework)).toBeNull();
    expect(profileChanges({ ...draft, name: " Study " }, homework)).toEqual({ name: "Study" });
    expect(profileChanges(toggleProfileRule(draft, "r2"), homework)).toEqual({ ruleIds: ["r1"] });
    const pick = { selection: "abc", counts: { apps: 1, categories: 0, websites: 0 } };
    expect(profileChanges({ ...draft, mode: "allowOnly", pick }, homework)).toEqual({ mode: "allowOnly", ...pick });
  });

  it("creates a new profile with its pick in one write, so a refused pick leaves nothing behind", async () => {
    const calls: { path: string; method?: string; body?: unknown }[] = [];
    const request = (async (path: string, init?: { method?: string; body?: unknown }) => {
      calls.push({ path, ...init });
      return { id: "new" };
    }) as never;
    const pick = { selection: "abc", counts: { apps: 2, categories: 0, websites: 0 } };
    await saveProfile(request, "kid", { ...blankProfileDraft(), name: "Bedtime", ruleIds: ["r1"], pick }, null);
    expect(calls).toEqual([{ path: "/api/v1/groups/kid/screen-time/profiles", method: "POST", body: { name: "Bedtime", mode: "block", ruleIds: ["r1"], ...pick } }]);
  });

  it("asks before deleting with what stops first, then what stays", () => {
    expect(deleteProfileConfirm({ name: "Homework", ruleIds: ["r1"] }, "Sam", rules, ENGLISH)).toMatchObject({
      title: "Delete “Homework”?",
      message: "Sam’s device stops turning these apps off during Homework time. The rule stays and still blocks at home.",
      confirmLabel: "Delete profile",
    });
    expect(deleteProfileConfirm(homework, "Sam", rules, ENGLISH).message).toBe("Sam’s device stops turning these apps off. Its rules stay and still block at home.");
    expect(deleteProfileConfirm({ name: "Homework", ruleIds: [] }, "Sam", rules, ENGLISH).message).toBe("Sam’s device stops turning these apps off.");
  });
});
