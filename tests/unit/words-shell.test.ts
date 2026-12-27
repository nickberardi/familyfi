import { describe, expect, it, vi } from "vitest";
import { FILES, tableFor, wordsFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import knownNames from "@/i18n/known-names.json";
import { createWords, type Words } from "@/i18n/words";
import { alertActions, alertFallbackText, alertKindLabels, alertsCardCopy, alertSoundCopy, alertText, meAlertFallbackText } from "@/lib/alert-copy";
import { ALERT_KINDS } from "@/lib/alert-kinds";
import { ApiMismatchError, apiCompatCopy } from "@/lib/api-compat";
import type { ApiRequest } from "@/lib/api-client";
import { askCard, askCardCopy, windowSign } from "@/lib/ask-alert";
import { pairingErrorMessage } from "@/lib/companion-pairing";
import { createHouseholdStore } from "@/lib/household-store";
import { knownName } from "@/lib/known-names";
import { leaveUnsavedCopy } from "@/lib/leave-guard";
import { NAV, navFooterCopy, SETUP_NAV_ITEM } from "@/lib/nav";
import { meNetworkCopy } from "@/lib/paired-app";
import { internetRulePresets, type Rule } from "@/lib/rules";
import {
  existingSuggestedRules,
  saveMembers,
  saveSchedules,
  SCHEDULE_SUGGESTIONS,
  SETUP_LEDES,
  setupCta,
  setupFoot,
  setupStepError,
  suggestionAppliesTo,
  suggestionRules,
  suggestionTimes,
  type SetupMember,
} from "@/lib/setup";
import { SETUP_STEP_IDS, setupCopy, setupStepView, type SetupInputs } from "@/lib/setup-steps";
import { SIGN_IN_FAILED, SIGN_IN_NOTE, SIGN_IN_UNREACHABLE, SIGN_IN_UNREADABLE, signInError } from "@/lib/sign-in";
import alerts from "../fixtures/alert-vectors.json";
import cards from "../fixtures/ask-card-vectors.json";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const ODD = ["{{count}} & 50%", "$t(setup.back)", "<b>Sam</b>"] as const;

const table = tableFor("en");
/** English with some entries of an area replaced. */
const wordsWith = (area: string, entries: Record<string, string>) => createWords("en", { ...table, [area]: { ...table[area], ...entries } });

/** What a copy object says, its functions called with `value`. */
function called(copy: object, value: unknown = 2): unknown[] {
  return Object.values(copy).map((each) => (typeof each === "function" ? each(value, value) : each && typeof each === "object" ? called(each, value) : each));
}

/** Everything `say` writes comes from the language files, and reads as it does in English. */
function fromTheFiles(say: (words: Words) => unknown) {
  const marked = strings(say(MARKED));
  expect(marked.length).toBeGreaterThan(0);
  for (const text of marked) expect(outsideMarks(text), text).toMatch(/^[\s·,✓]*$/);
  expect(marked.map(unmarked)).toEqual(strings(say(ENGLISH)));
}

const FAMILY: SetupMember[] = [
  { id: "g1", name: "Nick", role: "adult" },
  { id: "g2", name: "Ava", role: "teen" },
  { id: "g3", name: "Leo", role: "child" },
];

describe("a phone's alerts", () => {
  it("say what the shared vectors say, all of it from the language files", () => {
    for (const { envelope, text, name } of [...alerts.cases, ...alerts.meCases]) {
      expect(alertText(envelope.k, envelope.d, null, ENGLISH), name).toEqual(text);
      if (text) fromTheFiles((words) => alertText(envelope.k, envelope.d, null, words));
    }
    for (const { data, timeZone, now, card } of cards.cards) {
      const say = (words: Words) => {
        const { sign, ...shown } = askCard(data as Parameters<typeof askCard>[0], timeZone, new Date(now), words);
        return { sign, shown };
      };
      const { sign, ...shown } = card;
      expect(say(ENGLISH)).toEqual({ sign, shown });
      // The rule's and people's names stand outside the marks only when an entry is a bare name.
      expect(strings(say(MARKED).shown).map(unmarked)).toEqual(strings(shown));
    }
  });

  describe("on the phone's own clock", () => {
    // A Monday, 8 PM on the phone.
    const phone = { timeZone: "America/New_York", now: new Date("2027-01-05T01:00:00Z"), previous: [] };
    const seconds = (time: string) => new Date(time).getTime() / 1000;
    const TODAY = seconds("2027-01-05T02:30:00Z");
    const TOMORROW = seconds("2027-01-05T12:00:00Z");
    const SUNDAY = seconds("2027-01-10T22:00:00Z");
    const NEXT_MONDAY = seconds("2027-01-11T22:00:00Z");
    const PAST = seconds("2027-01-05T00:59:00Z");
    const answered = (data: Record<string, unknown>, on: Parameters<typeof alertText>[2] = phone, words: Words = ENGLISH) =>
      alertText("ask.answered", { a: "yes", b: "Nick", ...data }, on, words)!.body;

    it("say when a yes ends, today, tomorrow, by its weekday, or that it has no end", () => {
      const lasts = (data: Record<string, unknown>, on = phone) => [TODAY, TOMORROW, SUNDAY, null].map((u) => answered({ ...data, u }, on));
      expect(lasts({ r: "Bedtime" })).toEqual([
        "Bedtime is off until 9:30 PM.",
        "Bedtime is off until tomorrow at 7:00 AM.",
        "Bedtime is off until Sunday at 5:00 PM.",
        "Bedtime is off for now.",
      ]);
      expect(lasts({ r: "Bedtime", t: "Den TV" })).toEqual([
        "Bedtime is off on Den TV until 9:30 PM.",
        "Bedtime is off on Den TV until tomorrow at 7:00 AM.",
        "Bedtime is off on Den TV until Sunday at 5:00 PM.",
        "Bedtime is off on Den TV for now.",
      ]);
      expect(lasts({})).toEqual(["You're unblocked until 9:30 PM.", "You're unblocked until tomorrow at 7:00 AM.", "You're unblocked until Sunday at 5:00 PM.", "You're unblocked."]);
      expect(lasts({ t: "Den TV" })).toEqual(["Den TV is unblocked until 9:30 PM.", "Den TV is unblocked until tomorrow at 7:00 AM.", "Den TV is unblocked until Sunday at 5:00 PM.", "Den TV is unblocked."]);
      // This phone blocks the child's apps itself, but never a shared Thing's.
      const blocks = { ...phone, blocksApps: true };
      const apps = [
        "Open FamilyFi Me to use your apps until 9:30 PM.",
        "Open FamilyFi Me to use your apps until tomorrow at 7:00 AM.",
        "Open FamilyFi Me to use your apps until Sunday at 5:00 PM.",
        "Open FamilyFi Me to use your apps.",
      ];
      expect(lasts({ r: "Bedtime" }, blocks)).toEqual(apps);
      expect(lasts({}, blocks)).toEqual(apps);
      expect(lasts({ r: "Bedtime", t: "Den TV" }, blocks)).toEqual(lasts({ r: "Bedtime", t: "Den TV" }));
      expect(lasts({ t: "Den TV" }, blocks)).toEqual(lasts({ t: "Den TV" }));
    });

    it("say less for a yes that is over, a week away, or has no clock or end to go by", () => {
      const less = "Open FamilyFi Me to see how long.";
      for (const blocksApps of [false, true]) {
        for (const data of [{ r: "Bedtime" }, { r: "Bedtime", t: "Den TV" }, {}, { t: "Den TV" }]) {
          for (const u of [PAST, NEXT_MONDAY, undefined]) expect(answered({ ...data, u }, { ...phone, blocksApps })).toBe(less);
          expect(answered({ ...data, u: TODAY }, null)).toBe(less);
        }
      }
      expect(answered({ r: "Bedtime", u: null }, null)).toBe("Bedtime is off for now.");
    });

    it("take each of those sentences from the language files, a time as one phrase", () => {
      for (const blocksApps of [false, true]) {
        for (const data of [{ r: "Bedtime" }, { r: "Bedtime", t: "Den TV" }, {}, { t: "Den TV" }]) {
          for (const u of [TODAY, TOMORROW, SUNDAY, null]) fromTheFiles((words) => alertText("ask.answered", { a: "yes", ...data, u }, { ...phone, blocksApps }, words));
        }
      }
      const words = wordsWith("alerts", { answeredOff: "{{until}}: {{rule}}", untilTomorrow: "bis morgen um {{time}}" });
      expect(answered({ r: "Bedtime", u: TOMORROW }, phone, words)).toBe("bis morgen um 7:00 AM: Bedtime");
    });

    it("name the rule a child's phone has newly paused", () => {
      const change = (name: string, until: number, words: Words) =>
        alertText("routine.changed", { overrides: [{ kind: "lift", ruleId: "r1", until: new Date(until * 1000).toISOString() }], routines: [{ ruleId: "r1", name }] }, phone, words);
      expect([TODAY, TOMORROW, SUNDAY, NEXT_MONDAY].map((until) => change("Homework", until, ENGLISH)!.body)).toEqual([
        "Homework is paused until 9:30 PM.",
        "Homework is paused until tomorrow at 7:00 AM.",
        "Homework is paused until Sunday at 5:00 PM.",
        "Open FamilyFi Me to see what changed.",
      ]);
      for (const until of [TODAY, NEXT_MONDAY]) fromTheFiles((words) => change("Homework", until, words));
      for (const name of ODD) expect(change(name, TODAY, ENGLISH)!.body).toBe(`${name} is paused until 9:30 PM.`);
    });
  });

  it("tell parents a rule didn't start, with and without its name and the child's", () => {
    const say = (data: Record<string, unknown>, words = ENGLISH) => alertText("me.routine", data, null, words)!;
    expect([{}, { n: "Cassie" }, { r: "Games" }, { n: "Cassie", r: "Games" }].map((data) => say({ p: "Cassie’s iPhone", ...data }).body)).toEqual([
      "Open FamilyFi to see why.",
      "Open Cassie’s page to see why.",
      "Screen Time didn’t start Games. Open FamilyFi to see why.",
      "Screen Time didn’t start Games. Open Cassie’s page to see why.",
    ]);
    expect([say({ p: "Cassie’s iPhone" }).title, say({}).title]).toEqual(["A rule didn’t start on Cassie’s iPhone", "A rule didn’t start on a FamilyFi Me phone"]);
    for (const data of [{}, { p: "iPhone", n: "Cassie" }, { r: "Games" }, { n: "Cassie", r: "Games" }]) fromTheFiles((words) => say(data, words));
    for (const name of ODD) expect(say({ p: name, n: name, r: name })).toEqual({ title: `A rule didn’t start on ${name}`, body: `Screen Time didn’t start ${name}. Open ${name}’s page to see why.` });
  });

  it("say all of the rule a yes lifts, for whom, and on which Thing", () => {
    const ask = { a: "rule" as const, r: "Bedtime", m: 30, w: 0 };
    const said = (data: Partial<Parameters<typeof askCard>[0]>) => [alertText("ask.new", { ...ask, ...data }, { timeZone: "UTC", now: new Date(0) }, ENGLISH), askCard({ ...ask, ...data }, "UTC", new Date(0), ENGLISH).body];
    expect(said({ n: "Cassie" })).toEqual([{ title: "Cassie asked for 30 more minutes", body: "Yes lifts all of Bedtime for Cassie for 30 minutes." }, "Yes lifts all of Bedtime for Cassie until 12:30 AM."]);
    expect(said({})).toEqual([{ title: "Your child asked for 30 more minutes", body: "Yes lifts all of Bedtime for your child for 30 minutes." }, "Yes lifts all of Bedtime for your child until 12:30 AM."]);
    expect(said({ n: "Cassie", t: "Games" })).toEqual([{ title: "Cassie asked for 30 more minutes on Games", body: "Yes lifts all of Bedtime on Games for 30 minutes." }, "Yes lifts all of Bedtime on Games until 12:30 AM."]);
    expect(said({ t: "Games" })[0]).toMatchObject({ title: "Your child asked for 30 more minutes on Games" });
    // An ask that names no rule still says what a yes does.
    expect([{ n: "Cassie" }, {}, { t: "Games" }].map((data) => said({ ...data, r: undefined })[1])).toEqual([
      "Yes lifts the rule for Cassie until 12:30 AM.",
      "Yes lifts the rule for your child until 12:30 AM.",
      "Yes lifts the rule on Games until 12:30 AM.",
    ]);
    for (const data of [{ n: "Cassie" }, {}, { t: "Games" }, { n: "Cassie", t: "Games" }]) {
      for (const r of ["Bedtime", undefined]) {
        fromTheFiles((words) => [alertText("ask.new", { ...ask, ...data, r }, null, words), askCard({ ...ask, ...data, r }, "UTC", new Date(0), words).body]);
      }
    }
  });

  it("count new devices and problems", () => {
    const words = wordsWith("alerts", { newDevicesBody_other: "[{{count}}]", checkupProblems_other: "<{{count}}>" });
    expect([0, 1, 2].map((n) => alertText("device.new", { n }, null, words)!.body)).toEqual(["A new device is waiting in Unassigned.", "A new device is waiting in Unassigned.", "[2]"]);
    expect([0, 1, 2].map((n) => alertText("checkup.problem", { n }, null, words)!.title)).toEqual(["Checkup found a problem", "Checkup found a problem", "<2>"]);
  });

  it("show a name as it was typed", () => {
    for (const name of ODD) {
      expect(alertText("device.new", { n: 1, h: name }, null, ENGLISH)!.body).toBe(`${name} is waiting in Unassigned.`);
      expect(alertText("ask.new", { n: name, t: name, a: "pause", m: 30 }, null, ENGLISH)!.title).toBe(`${name} asked to unblock ${name} for 30 minutes`);
      expect(askCard({ n: name, a: "pause", m: 30 }, "UTC", new Date(0), ENGLISH)).toMatchObject({ line: `${name} is blocked`, body: `Yes unblocks ${name} for 30 minutes.` });
    }
  });

  it("have a sentence of their own when a child has no name", () => {
    const words = wordsWith("alerts", { askMoreUnnamed: "One", askUnblockUnnamedFor: "Two {{thing}} {{length}}", cardYesLiftsForUnnamed: "Three {{rule}} {{time}}", cardAskedForUnnamed: "Four" });
    expect(alertText("ask.new", { a: "rule" }, null, words)!.title).toBe("One");
    expect(alertText("ask.new", { a: "pause", t: "TV", m: 60 }, null, words)!.title).toBe("Two TV 1 hour");
    expect(askCard({ a: "rule", r: "Bedtime", m: 30, w: 0 }, "UTC", new Date(0), words)).toMatchObject({ title: "Four", body: "Three Bedtime 12:30 AM" });
  });

  it("have a label for each kind", () => {
    expect(Object.keys(alertKindLabels(ENGLISH)).sort()).toEqual([...ALERT_KINDS].sort());
    fromTheFiles((words) => [alertFallbackText(words), meAlertFallbackText(words), alertActions(words), alertKindLabels(words), alertsCardCopy(words), called(alertSoundCopy(words)), askCardCopy(words)]);
  });
});

describe("names FamilyFi knows", () => {
  it("are every rule setup suggests and every one-tap preset, by the name each is saved under", () => {
    for (const suggestion of SCHEDULE_SUGGESTIONS) {
      for (const rule of suggestion.rules) expect(knownName(ENGLISH.t(rule.name))).toBe(rule.id);
    }
    const presets = ["child", "teen"].flatMap((familyRole) => internetRulePresets({ kind: "family", familyRole }, ENGLISH));
    expect(presets.map((preset) => knownName(preset.name))).toEqual(["bedtime", "homework", "bedtime", "schoolNights"]);
  });

  it("are found in every language FamilyFi has text in", () => {
    for (const language of Object.keys(FILES)) {
      const words = wordsFor(language);
      for (const { id, name } of SCHEDULE_SUGGESTIONS.flatMap((suggestion) => suggestion.rules)) expect([language, id, knownName(words.t(name))]).toEqual([language, id, id]);
      const presets = ["child", "teen"].flatMap((familyRole) => internetRulePresets({ kind: "family", familyRole }, words));
      expect([language, ...presets.map((preset) => knownName(preset.name))]).toEqual([language, "bedtime", "homework", "bedtime", "schoolNights"]);
    }
  });

  it("are the eight in known-names.json, each found by all its names, one no language gives now included", () => {
    expect(Object.keys(knownNames)).toEqual(["childrensBedtime", "teensBedtime", "bedtime", "homework", "homeworkTime", "dinner", "schoolMornings", "schoolNights"]);
    // By hand: a household may still have a rule saved under a name FamilyFi has since reworded.
    const given = new Set(Object.values(FILES).flatMap(({ rules, setup }) => Object.values({ ...rules, ...setup })));
    expect(Object.values(knownNames).flat().filter((name) => !given.has(name))).toContain("Homework time");
    for (const [known, names] of Object.entries(knownNames)) for (const name of names) expect(knownName(name), name).toBe(known);
  });

  it("are not a name a family chose, nor a property of the list", () => {
    for (const name of ["Sam's bedtime", "bedtime", "", "constructor", "homework"]) expect(knownName(name)).toBeNull();
  });

  it("give a window its sign", () => {
    expect(["Bedtime", "Homework time", "Homework", "School nights", "Children’s bedtime"].map(windowSign)).toEqual(["moon", "book", null, null, null]);
  });

  it("find a rule setup made however setup words it now", () => {
    expect(existingSuggestedRules([{ id: "r1", name: "Teens’ bedtime", groupIds: ["g2"] }, { id: "r2", name: "Bedtime" }])).toEqual({ teensBedtime: { id: "r1", groupIds: ["g2"] } });
  });
});

describe("first-time setup", () => {
  it("saves a suggested rule under the name it shows", async () => {
    const words = wordsWith("setup", { ruleTeensBedtime: "Schlafenszeit" });
    expect(suggestionRules(SCHEDULE_SUGGESTIONS[0]!, FAMILY, words).map((rule) => rule.name)).toEqual(["Children’s bedtime", "Schlafenszeit"]);
    const names: string[] = [];
    const request = (async (_path: string, init: { body?: { name: string } }) => {
      names.push(init.body!.name);
      return { rule: { id: "r" } };
    }) as unknown as ApiRequest;
    await saveSchedules(request, [SCHEDULE_SUGGESTIONS[0]!], FAMILY, {}, words);
    expect(names).toEqual(["Children’s bedtime", "Schlafenszeit"]);
  });

  it("takes every word from the language files", () => {
    const fields = { wrote: false, connected: false, savedKey: false, host: "", apiKey: "", selectedNetworks: [], members: [] };
    const login = { groupId: "g1", username: "nick", password: "long-enough", confirm: "long-enough" };
    fromTheFiles((words) => [
      SETUP_LEDES.map((lede) => words.t(lede)),
      [0, 1, 2, 3].map((step) => setupStepError(step, fields, words)),
      setupStepError(1, { ...fields, host: "10.0.0.1" }, words),
      [{ username: "" }, { password: "short" }, { confirm: "other" }].map((wrong) => setupStepError(4, { ...fields, login: { ...login, ...wrong } }, words)),
      [0, 1, 4, 5, 6].map((step) => setupCta(step, false, undefined, words)),
      (["skip", "retry", "made"] as const).map((state) => setupCta(4, true, state, words)),
      [setupFoot(0, words), setupFoot(5, words)],
      SCHEDULE_SUGGESTIONS.map((item) => [words.t(item.name), words.t(item.what), suggestionTimes(item, words), suggestionAppliesTo(item, FAMILY, words), suggestionAppliesTo(item, [], words)]),
      called(setupCopy(words)),
    ]);
  });

  it("says something when a failure has no message", async () => {
    const request = (() => Promise.reject("no")) as unknown as ApiRequest;
    const words = wordsWith("setup", { somethingWrong: "Hm." });
    expect((await saveMembers(request, [{ name: "Leo", role: "child" }], words)).error).toBe("Hm.");
  });
});

describe("the Setup page's steps", () => {
  const input = (count: number, off: number): SetupInputs => ({
    household: { timezone: "UTC", consoleTimezone: "Europe/Berlin" },
    // Each waits in Unassigned, or has a private address in a family member's group.
    devices: Array.from({ length: count }, (_, index) => [
      { mac: `f4:00:00:00:00:0${index}`, groupId: null, assignment: "quarantined" as const, inScope: true, connectionType: "wireless" },
      { mac: `02:00:00:00:00:0${index}`, groupId: "g1", assignment: "assigned" as const, inScope: true, connectionType: "wireless" },
    ]).flat(),
    groups: [{ id: "g1", kind: "family" }],
    rules: ["quarantine", "dns", "countries"].map((id, index) => ({ id, enabled: index >= off })),
    accounts: [],
  });

  it("count what is left in whole sentences", () => {
    const body = (id: "devices" | "privateAddresses" | "protection", count: number) => setupStepView(id, input(count, count), ENGLISH).body;
    expect([0, 1, 2].map((count) => body("devices", count))).toEqual([
      "Your family’s rules reach a device once it’s in a group.",
      "1 device isn’t in a group yet. Your family’s rules don’t reach it until it is.",
      "2 devices aren’t in a group yet. Your family’s rules don’t reach them until they are.",
    ]);
    expect([0, 1, 2].map((count) => body("privateAddresses", count))).toEqual([
      "A phone with a private address can lose its rules when the address changes.",
      "1 device in your family’s groups uses one. When the address changes, the device loses its rules.",
      "2 devices in your family’s groups use one. When the address changes, the device loses its rules.",
    ]);
    expect([0, 1, 2, 3].map((count) => body("protection", count))).toEqual([
      "Checkup turns on the protection FamilyFi recommends.",
      "Quarantine is off. Checkup turns it on.",
      "Quarantine and Lock DNS are off. Checkup turns them on.",
      expect.stringMatching(/^Quarantine, Lock DNS and .+ are off\. Checkup turns them on\.$/),
    ]);
  });

  it("take every word from the language files", () => {
    for (const count of [0, 1, 2]) {
      fromTheFiles((words) =>
        SETUP_STEP_IDS.map((id) => {
          const { title, body, done, action } = setupStepView(id, input(count, count), words);
          return [title, body, done, action.label];
        }),
      );
    }
  });
});

describe("the frame around every page", () => {
  it("takes its words from the language files", () => {
    fromTheFiles((words) => [
      NAV.map((group) => [words.t(group.title), group.items.map((item) => words.t(item.label))]),
      words.t(SETUP_NAV_ITEM.label),
      [navFooterCopy(words).star, navFooterCopy(words).report],
      leaveUnsavedCopy(words),
      [SIGN_IN_UNREACHABLE, SIGN_IN_UNREADABLE, SIGN_IN_FAILED, SIGN_IN_NOTE].map((key) => words.t(key)),
      signInError({ ok: false, body: null }, words),
      called(apiCompatCopy(words), "2.4.1"),
    ]);
  });

  it("words a server this app can't read in the language shown", () => {
    const words = wordsWith("shell", { updatePairApp: "Neue App.", updatePairServer: "Neuer Server." });
    const versions = { appApiVersion: "2.4.1", serverApiVersion: "1.0.0" };
    expect(pairingErrorMessage(new ApiMismatchError({ status: "update_app", ...versions }), words)).toBe("Neue App.");
    expect(pairingErrorMessage(new ApiMismatchError({ status: "update_server", ...versions }), words)).toBe("Neuer Server.");
  });

  it("speaks of a family member without a name in sentences of their own", () => {
    const words = wordsWith("connect", { meNetworkLookingUnnamed: "Suche…" });
    expect(meNetworkCopy(null, words).looking).toBe("Suche…");
    expect(strings(called(meNetworkCopy(null, ENGLISH), "Sam"))).toEqual(strings(called(meNetworkCopy("your family member", ENGLISH), "Sam")));
  });
});

describe("the household store's notices", () => {
  const rule = { id: "r1", builtIn: null } as unknown as Rule;
  /** A store whose reads all work, and whose write answers with a change. */
  function store(words: () => Words, outcome: { status: string; error: string | null }) {
    const request = (async (path: string) => (path === "/api/v1/groups" ? { groups: [] } : {})) as unknown as ApiRequest;
    return createHouseholdStore({ request, words, waitForChange: async () => outcome });
  }

  it("are in the language shown when they are written, not when the store was made", async () => {
    let words = ENGLISH;
    const each = store(() => words, { status: "pending", error: null });
    await each.mutate(async () => ({ rule }));
    expect(each.getState().notice).toBe("Saved.");
    words = wordsWith("shell", { storeSaved: "Gespeichert.", storePending: "Läuft.", storeFailed: "Fehler." });
    await each.mutate(async () => ({ rule }));
    expect(each.getState().notice).toBe("Gespeichert.");
    await each.mutate(async () => ({ rule, change: { changeId: "c1" } }));
    await vi.waitFor(() => expect(each.getState().notice).toBe("Läuft."));
    await each.mutate(() => Promise.reject("no"));
    expect(each.getState().error).toBe("Fehler.");
  });

  it("say how a change ended", async () => {
    const words = wordsWith("shell", { storePartial: "Partly.", storeNotApplied: "Not.", storeApplied: "All." });
    for (const [status, field, text] of [["partial", "notice", "Partly."], ["failed", "error", "Not."], ["applied", "notice", "All."]] as const) {
      const each = store(() => words, { status, error: null });
      await each.mutate(async () => ({ rule, change: { changeId: "c1" } }));
      await vi.waitFor(() => expect(each.getState()[field]).toBe(text));
    }
  });
});
