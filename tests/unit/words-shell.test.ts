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
      expect(alertText(envelope.k, envelope.d, ENGLISH), name).toEqual(text);
      if (text) fromTheFiles((words) => alertText(envelope.k, envelope.d, words));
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

  it("count new devices and problems", () => {
    const words = wordsWith("alerts", { newDevicesBody_other: "[{{count}}]", checkupProblems_other: "<{{count}}>" });
    expect([0, 1, 2].map((n) => alertText("device.new", { n }, words)!.body)).toEqual(["A new device is waiting in Unassigned.", "A new device is waiting in Unassigned.", "[2]"]);
    expect([0, 1, 2].map((n) => alertText("checkup.problem", { n }, words)!.title)).toEqual(["Checkup found a problem", "Checkup found a problem", "<2>"]);
  });

  it("show a name as it was typed", () => {
    for (const name of ODD) {
      expect(alertText("device.new", { n: 1, h: name }, ENGLISH)!.body).toBe(`${name} is waiting in Unassigned.`);
      expect(alertText("ask.new", { n: name, t: name, a: "pause", m: 30 }, ENGLISH)!.title).toBe(`${name} asked to unblock ${name} for 30 minutes`);
      expect(askCard({ n: name, a: "pause", m: 30 }, "UTC", new Date(0), ENGLISH)).toMatchObject({ line: `${name} is paused`, body: `Yes unpauses ${name} for 30 minutes.` });
    }
  });

  it("have a sentence of their own when a child has no name", () => {
    const words = wordsWith("alerts", { askMoreUnnamed: "One", askUnblockUnnamedFor: "Two {{thing}} {{length}}", cardYesGivesUnnamed: "Three {{time}}", cardAskedForUnnamed: "Four" });
    expect(alertText("ask.new", { a: "rule" }, words)!.title).toBe("One");
    expect(alertText("ask.new", { a: "pause", t: "TV", m: 60 }, words)!.title).toBe("Two TV 1 hour");
    expect(askCard({ a: "rule", r: "Bedtime", m: 30, w: 0 }, "UTC", new Date(0), words)).toMatchObject({ title: "Four", body: "Three 12:30 AM" });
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

  it("are the eight in known-names.json, each with its name in every language", () => {
    expect(knownNames).toMatchObject({
      childrensBedtime: ["Children’s bedtime", "Schlafenszeit der Kinder", "Coucher des enfants", "Hora de dormir de los niños", "Ora di dormire dei bambini"],
      teensBedtime: ["Teens’ bedtime", "Schlafenszeit der Teenager", "Coucher des ados", "Hora de dormir de los adolescentes", "Ora di dormire degli adolescenti"],
      bedtime: ["Bedtime", "Schlafenszeit", "Heure du coucher", "Hora de dormir", "Ora di dormire"],
      homework: ["Homework", "Hausaufgaben", "Devoirs", "Tarea", "Compiti"],
      homeworkTime: ["Homework time"],
      dinner: ["Dinner", "Abendessen", "Repas du soir", "Cena"],
      schoolMornings: ["School mornings", "Morgens vor der Schule", "Matins d’école", "Mañanas de clase", "Mattine di scuola"],
      schoolNights: ["School nights", "Abends vor Schultagen", "Veilles d’école", "Noches antes de clase", "Sere prima della scuola"],
    });
    expect(Object.keys(knownNames)).toHaveLength(8);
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
