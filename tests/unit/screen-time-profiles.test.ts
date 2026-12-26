import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { API_VERSION } from "@/lib/api-compat";
import {
  MAX_PROFILE_WEBSITES,
  noAppsYet,
  screenTimeCopy,
  blankProfileDraft,
  countsText,
  deleteProfileConfirm,
  addProfileWebsite,
  picked,
  profileChanges,
  profileDraft,
  profileRules,
  profileSummary,
  profileWhen,
  removeProfileWebsite,
  saveProfile,
  screenTimeDevice,
  supportsScreenTimeProfiles,
  setProfileWebFilter,
  settingsDevice,
  toggleProfileRule,
  toggleProfileSetting,
  webFilterChoice,
  type ScreenTimeProfile,
} from "@/lib/screen-time-profiles";

const NO_APPS_YET = noAppsYet(ENGLISH);
const SCREEN_TIME_COPY = screenTimeCopy(ENGLISH);

const homework: ScreenTimeProfile = { id: "p1", name: "Homework", mode: "block", counts: { apps: 6, categories: 0, websites: 0 }, ruleIds: ["r2", "r1"], settings: {} };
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
    await saveProfile(request, "kid", { ...blankProfileDraft(), name: "Bedtime", ruleIds: ["r1"], pick }, null, ENGLISH);
    expect(calls).toEqual([{ path: "/api/v1/groups/kid/screen-time/profiles", method: "POST", body: { name: "Bedtime", mode: "block", ruleIds: ["r1"], ...pick } }]);
  });

  it("creates a profile with its settings, and leaves them out when none is set", async () => {
    const calls: { body?: unknown }[] = [];
    const request = (async (_path: string, init?: { body?: unknown }) => {
      calls.push({ body: init?.body });
      return { id: "new" };
    }) as never;
    const draft = toggleProfileSetting({ ...blankProfileDraft(), name: "School" }, "denySiri");
    await saveProfile(request, "kid", draft, null, ENGLISH);
    expect(calls[0]!.body).toEqual({ name: "School", mode: "block", ruleIds: [], settings: { denySiri: true } });
  });

  it("switches a setting on and off, keeping only true flags", () => {
    const on = toggleProfileSetting(blankProfileDraft(), "denyAppInstallation");
    expect(on.settings).toEqual({ denyAppInstallation: true });
    expect(toggleProfileSetting(on, "denyAppInstallation").settings).toEqual({});
  });

  it("chooses the web filter, and only these starts with no websites and drops them when left", () => {
    const draft = blankProfileDraft();
    expect(webFilterChoice(draft.settings)).toBe("off");
    const adult = setProfileWebFilter(draft, "adult");
    expect(adult.settings).toEqual({ webFilter: { kind: "adult" } });
    const only = addProfileWebsite(setProfileWebFilter(adult, "only"), "khanacademy.org", ENGLISH).draft;
    expect(webFilterChoice(only.settings)).toBe("only");
    expect(only.settings).toEqual({ webFilter: { kind: "only", domains: ["khanacademy.org"] } });
    expect(setProfileWebFilter(only, "off").settings).toEqual({});
    expect(setProfileWebFilter(only, "only")).toBe(only);
  });

  it("adds a website as the website rule does: normalised, once, and refused when it is not one", () => {
    const only = setProfileWebFilter(blankProfileDraft(), "only");
    const added = addProfileWebsite(only, " https://www.KhanAcademy.org/math ", ENGLISH);
    expect(added.error).toBeUndefined();
    expect(added.draft.settings.webFilter).toEqual({ kind: "only", domains: ["www.khanacademy.org"] });
    expect(addProfileWebsite(added.draft, "www.khanacademy.org", ENGLISH).draft).toBe(added.draft);
    expect(addProfileWebsite(only, "not a site", ENGLISH)).toEqual({ draft: only, error: "“not a site” is not a website domain." });
    expect(removeProfileWebsite(added.draft, "www.khanacademy.org").settings.webFilter).toEqual({ kind: "only", domains: [] });
  });

  it("stops at Apple's 50 websites", () => {
    let draft = setProfileWebFilter(blankProfileDraft(), "only");
    for (let index = 0; index < MAX_PROFILE_WEBSITES; index++) draft = addProfileWebsite(draft, `site${index}.example`, ENGLISH).draft;
    const over = addProfileWebsite(draft, "one-more.example", ENGLISH);
    expect(over.draft).toBe(draft);
    expect(over.error).toBe("A profile can have up to 50 websites. Remove one to add another.");
  });

  it("the settings' note names the child's one FamilyFi Me phone, else the child's device or devices", () => {
    const note = (phones: string[]) => SCREEN_TIME_COPY.profile.settings.note(settingsDevice("Sam", phones, ENGLISH), "Homework");
    expect(note(["Sam’s iPhone"])).toBe("These also change on Sam’s iPhone while Homework is on, and go back when it ends.");
    expect(note([])).toBe("These also change on Sam’s device while Homework is on, and go back when it ends.");
    expect(note(["Sam’s iPhone", "Sam’s iPad"])).toBe("These also change on Sam’s devices while Homework is on, and go back when it ends.");
    expect(SCREEN_TIME_COPY.profile.settings.note(settingsDevice("Sam", [], ENGLISH), "")).toBe("These also change on Sam’s device while this profile is on, and go back when it ends.");
  });

  it("reads a profile from a server before settings, which has none, as all off", () => {
    const { settings: _none, ...older } = homework;
    const draft = profileDraft(older);
    expect(draft.settings).toEqual({});
    expect(profileChanges(draft, older)).toBeNull();
    expect(profileChanges(toggleProfileSetting(draft, "denySiri"), older)).toEqual({ settings: { denySiri: true } });
  });

  it("compares websites as a set, so typed order alone sends nothing", () => {
    const saved = { ...homework, settings: { webFilter: { kind: "only" as const, domains: ["a.example", "b.example"] } } };
    const draft = { ...profileDraft(saved), settings: { webFilter: { kind: "only" as const, domains: ["b.example", "a.example"] } } };
    expect(profileChanges(draft, saved)).toBeNull();
  });

  it("sends the settings whole when they change, and refuses only these with no websites before sending", async () => {
    const draft = profileDraft(homework);
    const siri = toggleProfileSetting(draft, "denySiri");
    expect(profileChanges(siri, homework)).toEqual({ settings: { denySiri: true } });
    expect(profileChanges(draft, { ...homework, settings: { denySiri: true } })).toEqual({ settings: {} });
    expect(profileChanges(profileDraft({ ...homework, settings: { denySiri: true, webFilter: { kind: "adult" } } }), { ...homework, settings: { webFilter: { kind: "adult" }, denySiri: true } })).toBeNull();
    const calls: unknown[] = [];
    const request = (async (...args: unknown[]) => calls.push(args)) as never;
    await expect(saveProfile(request, "kid", setProfileWebFilter(draft, "only"), homework, ENGLISH)).rejects.toThrow("Add at least one website.");
    expect(calls).toEqual([]);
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
