import { describe, expect, it } from "vitest";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords } from "@/i18n/words";
import {
  askLengthChoices,
  askLengths,
  askLengthShort,
  askNote,
  internetVoice,
  meDaySubject,
  phoneVoice,
  tellDay,
  thingNote,
  thingTile,
  thingVoice,
  topAnswer,
  type DaySubject,
  type GroupDay,
} from "@/lib/child-day";
import type { PendingEnrollment } from "@/lib/companion-pairing";
import {
  connectionCopy,
  pendingHouseholdNote,
  pendingHouseholdSections,
  setupActions,
  setupSteps,
  trustExplanation,
} from "@/lib/companion-setup";
import { headsUpBlocks, headsUpNotices, headsUpTimeline, headsUpWords } from "@/lib/heads-up";
import { houseAddedNotice, houseAddedTitle, houseLocationCopy, houseName, housesCopy } from "@/lib/house-copy";
import { minutesText } from "@/lib/lengths";
import type { RoutinePattern } from "@/lib/routine-pattern";
import { routineCardView, routineStillOnLine } from "@/lib/routine-status";
import { addProfileWebsite, countsText, deleteProfileConfirm, profileSettingsProblem, profileSummary, profileWhen, screenTimeCopy, settingsDevice } from "@/lib/screen-time-profiles";
import { watchCopy, watchGroupsLine } from "@/lib/watch";
import { meWatchAppCopy, watchAppCopy, watchNoun, watchPhoneNoun } from "@/lib/watch-app-copy";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NY = "America/New_York";
/** Monday 16 November 2026, 8 PM in New York. */
const EVENING = new Date("2026-11-17T01:00:00Z");
const NOW = 15 * 60 + 45;
const ODD = ["{{count}} & 50%", "$t(child.dayNow)"] as const;
const BEDTIME = { label: "Bedtime", from: 21 * 60, to: 31 * 60 };
const VOICES = { phone: phoneVoice, internet: internetVoice, thing: thingVoice };

const table = tableFor("en");
const wordsWith = (child: Record<string, string>) => createWords("en", { ...table, child: { ...table.child, ...child } });

const me = (patch: Partial<GroupDay> = {}): GroupDay => ({ group: { id: "g1", name: "Emma" }, timezone: NY, pause: null, allowance: null, windows: [], alwaysOn: [], askAheadMinutes: 5, ...patch });
const bedtime = { ruleId: "r1", ruleName: "Nights", name: "Bedtime", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00", allowed: null };

/** Emma's routine at EVENING: every rule named is on, but for those lifted. */
const routine = (on: string[], lifted: string[] = []): RoutinePattern => ({
  routines: [...on, ...lifted].map((name) => ({ ruleId: name, name, always: true, windows: [], effect: { kind: "profile", profileId: "p" } })),
  overrides: lifted.map((ruleId) => ({ kind: "lift", ruleId, until: null })),
  profiles: {},
  always: null,
});

type Phone = Parameters<typeof routineCardView>[0]["phones"][number];

const phone = (patch: Partial<NonNullable<Phone["routineReport"]>> = {}, more: Partial<Phone> = {}): Phone => ({
  id: "one",
  displayName: "Emma’s iPhone",
  routineSentAt: null,
  routineReport: { appliedAt: "2026-11-16T21:29:00Z", refused: [], unmatched: [], authorization: "child", notices: "allowed", ...patch },
  ...more,
});

/** The Screen Time card's own view of these phones, at EVENING. */
const card = (phones: Phone[], words = ENGLISH, pattern = routine(["Bedtime"]), alertsOff = false) =>
  routineCardView({ child: "Emma", phones, pattern, now: EVENING, timeZone: NY, alertsOff, words });

const DRAFT = { name: "Homework", mode: "block" as const, ruleIds: [], pick: null, settings: {} };
/** One phone in each state the card speaks of. */
const ROUTINE_PHONES: Phone[][] = [
  [phone()],
  [phone({}, { routineSentAt: "2026-11-17T00:30:00Z" })],
  [phone({ authorization: "individual", refused: ["Bedtime"] })],
  ...["2026-11-15T21:29:00Z", "2026-11-11T21:29:00Z", "2026-10-12T20:29:00Z"].map((appliedAt) => [phone({ appliedAt, notices: "denied" as const })]),
];

/** What each screen says of a day, in one voice. */
function told(subject: DaySubject, now: number, voice: keyof typeof VOICES, words = ENGLISH) {
  const story = tellDay(subject, now, VOICES[voice](words), undefined, words);
  return { story, top: topAnswer(story, words), tile: thingTile(story, words), note: thingNote(story, words), ask: askNote(story, words) };
}

const pausedBy = (by?: string): DaySubject => ({ pause: { ...(by ? { by } : {}), from: 15 * 60, to: 17 * 60 }, windows: [BEDTIME] });
const endedBy = (by?: string): DaySubject => ({ ...pausedBy(by), ask: { state: "yes", at: NOW - 5, answeredAt: NOW - 2, ...(by ? { by } : {}) } });

/** Days that between them reach every way one is told. */
const DAYS: [DaySubject, number][] = [
  [{ windows: [] }, NOW],
  [{ windows: [BEDTIME] }, NOW],
  [{ windows: [BEDTIME] }, 21 * 60 - 3],
  [{ windows: [BEDTIME] }, 22 * 60],
  [pausedBy("Dad"), NOW],
  [pausedBy(), NOW],
  [{ windows: [], pause: { from: 0, to: 1440, open: true } }, NOW],
  [endedBy("Dad"), NOW],
  [endedBy(), NOW],
  [{ windows: [], always: [{ label: "Grounded" }] }, NOW],
  [{ windows: [], always: [{ label: "Grounded", allowed: { by: "Mom", until: NOW + 30 } }] }, NOW],
  [{ windows: [], always: [{ label: "Grounded", allowed: { until: NOW + 30 } }] }, NOW],
  [{ windows: [{ ...BEDTIME, allowed: { by: "Mom", until: 22 * 60 } }] }, 21 * 60 + 10],
  [{ windows: [{ ...BEDTIME, allowed: { until: 22 * 60 } }] }, 21 * 60 + 10],
  [{ windows: [BEDTIME], ask: { state: "yes", at: 21 * 60, answeredAt: 21 * 60 + 5, minutes: 30, by: "Mom" } }, 21 * 60 + 10],
  [{ windows: [BEDTIME], ask: { state: "yes", at: 21 * 60, answeredAt: 21 * 60 + 5, minutes: 30 } }, 21 * 60 + 10],
  [{ ...pausedBy("Dad"), ask: { state: "waiting", at: NOW - 5 } }, NOW],
  [{ windows: [BEDTIME], ask: { state: "waiting", at: 21 * 60, minutes: 30 } }, 21 * 60 + 10],
  [{ windows: [BEDTIME], ask: { state: "no", at: 21 * 60, answeredAt: 21 * 60 + 5, by: "Mom" } }, 21 * 60 + 10],
  [{ windows: [BEDTIME], ask: { state: "no", at: 21 * 60, answeredAt: 21 * 60 + 5 } }, 21 * 60 + 10],
  [{ windows: [BEDTIME], ask: { state: "timedOut", at: 21 * 60 } }, 21 * 60 + 10],
];

describe("a child's day in its three voices", () => {
  it("says each voice's own whole sentences", () => {
    const says = (subject: DaySubject) => Object.keys(VOICES).map((voice) => told(subject, NOW, voice as keyof typeof VOICES).top);
    expect(says(pausedBy("Dad")).map((top) => [top.title, top.sentence])).toEqual([
      ["Blocked until 5 PM", "Dad blocked your apps."],
      ["Blocked until 5 PM", "Dad blocked your internet."],
      ["Blocked until 5 PM", "Dad blocked it."],
    ]);
    expect(says(pausedBy()).map((top) => top.sentence)).toEqual(["Your apps are blocked.", "Your internet is blocked.", "It is blocked."]);
    expect(says(endedBy("Dad")).map((top) => top.sentence)).toEqual([
      "Dad unblocked your apps. Bedtime starts at 9 PM.",
      "Dad unblocked your internet. Bedtime starts at 9 PM.",
      "Dad unblocked it. Bedtime starts at 9 PM.",
    ]);
    expect(says(endedBy()).map((top) => top.sentence)).toEqual([
      "Your apps are unblocked. Bedtime starts at 9 PM.",
      "Your internet is unblocked. Bedtime starts at 9 PM.",
      "It is unblocked. Bedtime starts at 9 PM.",
    ]);
  });

  it("asks and answers in each voice", () => {
    const voices = Object.values(VOICES).map((voice) => voice(ENGLISH));
    expect(voices.map((voice) => voice.endAsk)).toEqual(["Ask to unblock", "Ask to unblock", "Ask to unblock"]);
    expect(voices.map((voice) => voice.endWaiting("5 PM"))).toEqual([
      "You asked to be unblocked at 5 PM. Waiting for an answer.",
      "You asked to be unblocked at 5 PM. Waiting for an answer.",
      "You asked to unblock it at 5 PM. Waiting for an answer.",
    ]);
    expect(voices.map((voice) => voice.endDone("Dad", "5 PM"))).toEqual(["Dad unblocked your apps at 5 PM.", "Dad unblocked your internet at 5 PM.", "Dad unblocked it at 5 PM."]);
    expect(voices.map((voice) => voice.endDone(undefined, "5 PM"))).toEqual(["Your apps were unblocked at 5 PM.", "Your internet was unblocked at 5 PM.", "It was unblocked at 5 PM."]);
  });

  it("shows a name a family typed as it is, in every sentence that holds one", () => {
    for (const name of ODD) {
      expect(told(pausedBy(name), NOW, "phone").top.sentence).toBe(`${name} blocked your apps.`);
      expect(told(pausedBy(name), NOW, "phone").story.items[0]!.title).toBe(`Blocked by ${name}`);
      expect(told({ windows: [{ ...BEDTIME, label: name }] }, 22 * 60, "thing").note).toBe(`${name} until 7 AM. Ask here and your parents decide.`);
      expect(watchGroupsLine([name, "TV"], false, ENGLISH)).toBe(`Shows ${name} and TV`);
      expect(screenTimeCopy(ENGLISH).line(name)).toBe(`Profiles turn apps off on ${name}’s iPhone or iPad while a rule is on, at home and away.`);
      expect(houseAddedNotice("added", name, ENGLISH)).toBe(`${name} is added. This device shows it now.`);
    }
  });

  it("puts the words in the order the language wants", () => {
    const other = wordsWith({ dayUntil: "bis {{time}}", noteWindowUntil: "Bis {{time}}: {{window}}.", appsPausedBy: "Pausiert von {{name}}." });
    expect(told({ windows: [BEDTIME] }, 22 * 60, "thing", other).note).toMatch(/^Bis 7 AM: Bedtime\. /);
    expect(told(pausedBy("Dad"), NOW, "phone", other).top.sentence).toBe("Pausiert von Dad.");
    expect(told({ windows: [BEDTIME] }, 22 * 60, "thing", other).tile.line).toBe("bis 7 AM");
  });
});

describe("a length to ask for", () => {
  it("is short on a segment, and whole for a screen reader", () => {
    expect([0, 1, 15, 60, 105, 240].map((minutes) => askLengthShort(minutes, ENGLISH))).toEqual(["", "1m", "15m", "1h", "1h 45m", "4h"]);
    expect(askLengths(ENGLISH)).toEqual([
      { value: "30", label: "30 minutes", short: "30m" },
      { value: "60", label: "1 hour", short: "1h" },
    ]);
    expect(ENGLISH.t("child.askLengthChosen", { length: minutesText(90, ENGLISH) })).toBe("Change length, 1 hour 30 minutes chosen");
  });
});

describe("the heads-up", () => {
  const paused = me({ pause: { by: "Dad", since: "2026-11-17T00:00:00Z", until: "2026-11-17T01:30:00Z" } });

  it("names a pause in the language shown, though its block keeps one name", () => {
    const other = wordsWith({ dayPaused: "Pausiert", headsUpShortPauseEnds: "Pause endet in" });
    const blocks = headsUpBlocks(paused, EVENING, 1);
    expect(blocks[0]).toMatchObject({ name: "Blocked", pause: true });
    expect(headsUpTimeline(blocks, EVENING, NY, undefined, other)[0]).toMatchObject({ title: "Pausiert", name: "Pausiert", short: "Pause endet in" });
  });

  it("titles a late notice by the clock and a widget's one line whole", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime] }), EVENING, 1);
    expect(headsUpNotices(blocks, EVENING, NY, "apps", undefined, ENGLISH).map((notice) => notice.lateTitle)).toEqual(["Bedtime starts at 9 PM", "Bedtime ends at 7 AM"]);
    expect(headsUpTimeline(blocks, EVENING, NY, undefined, ENGLISH).map((entry) => entry.short)).toEqual(["Bedtime starts in", "Bedtime ends in", "Not blocked · Nothing planned"]);
    const pause = headsUpBlocks(paused, EVENING, 1);
    expect(headsUpNotices(pause, EVENING, NY, "apps", undefined, ENGLISH).map((notice) => notice.lateTitle)).toEqual(["You're unblocked at 8:30 PM"]);
    expect(headsUpTimeline(pause, EVENING, NY, undefined, ENGLISH)[0]!.short).toBe("Unblocked in");
  });
});

describe("Screen Time's counts", () => {
  const counts = (apps: number, categories = 0, websites = 0) => ({ apps, categories, websites });

  it("agree with none, one and several", () => {
    expect([counts(0), counts(1), counts(2), counts(1, 1, 1), counts(0, 2, 2)].map((each) => countsText(each, ENGLISH))).toEqual([
      "",
      "1 app",
      "2 apps",
      "1 app, 1 category and 1 website",
      "2 categories and 2 websites",
    ]);
    const { summary } = screenTimeCopy(ENGLISH).alwaysAllowed;
    expect([null, counts(0), counts(1), counts(2), counts(1, 1)].map(summary)).toEqual([
      "No apps chosen yet",
      "No apps chosen yet",
      "1 app stays on whatever is blocked",
      "2 apps stay on whatever is blocked",
      "1 app and 1 category stay on whatever is blocked",
    ]);
  });

  it("asks before a delete with a whole sentence for no rule, one and several", () => {
    const rules = [
      { id: "a", name: ODD[0] },
      { id: "b", name: "Dinner" },
    ];
    const message = (ruleIds: string[]) => deleteProfileConfirm({ name: "Homework", ruleIds }, "Sam", rules, ENGLISH).message;
    expect([[], ["gone"], ["a"], ["a", "b"]].map(message)).toEqual([
      "Sam’s device stops turning these apps off.",
      "Sam’s device stops turning these apps off.",
      `Sam’s device stops turning these apps off during ${ODD[0]}. The rule stays and still blocks at home.`,
      "Sam’s device stops turning these apps off. Its rules stay and still block at home.",
    ]);
  });
});

const PENDING = (trustMode: "pinned" | "system"): PendingEnrollment =>
  ({
    code: { pairingId: "cm1", token: "token", endpoint: { url: "https://familyfi.home", trustMode, spkiSha256: trustMode === "pinned" ? "PIN" : null }, keyFingerprint: "PRINT", edgeCredential: null },
    identity: { protocolVersion: 1, householdName: "Home", instanceId: "ff_home", publicKey: { kty: "OKP", crv: "Ed25519", x: "x" }, keyFingerprint: "PRINT" },
  }) as PendingEnrollment;

describe("the child area's text", () => {
  /** Everything these modules write, in the given language. */
  function everything(words = ENGLISH): unknown[] {
    const pauseBreak = me({ pauseBreak: { by: "Mom", until: "2026-11-17T01:30:00Z", pauseUntil: "2026-11-17T03:00:00Z" } });
    const days = [me(), me({ windows: [bedtime] }), pauseBreak, me({ pause: { by: null, since: "2026-11-17T00:00:00Z", until: null } })];
    const blocks = days.map((day) => headsUpBlocks(day, EVENING, 2));
    const screenTime = screenTimeCopy(words);
    const some = { apps: 2, categories: 1, websites: 1 };
    const called = (copy: Record<string, unknown>): unknown[] =>
      Object.entries(copy).map(([key, value]) => (typeof value === "function" ? value(...(key === "summary" ? [some] : ["Sam", "Homework", key === "stillOn" ? 2 : "Dinner"])) : value && typeof value === "object" ? called(value as Record<string, unknown>) : value));
    return [
      DAYS.map(([subject, now]) =>
        (Object.keys(VOICES) as (keyof typeof VOICES)[]).map((voice) => {
          const { story, top, tile, note, ask } = told(subject, now, voice, words);
          return [story.items.map((item) => [item.time, item.title, item.detail, item.ask?.label, item.status?.text]), story.bands.map((band) => [band.label, band.source, band.times]), top.title, top.sentence, tile.word, tile.line, note, ask?.text];
        }),
      ),
      days.map((day) => {
        const { subject, now, clock } = meDaySubject(day, EVENING);
        return tellDay(subject, now, phoneVoice(words), clock, words).items.map((item) => [item.title, item.detail]);
      }),
      askLengths(words).map(({ label, short }) => [label, short]),
      askLengthChoices(words).map((choice) => choice.label),
      [words.t("child.askLengthChosen", { length: minutesText(90, words) }), words.t("child.askLengthTitle"), words.t("child.askOtherLength"), words.t("child.topAlwaysWork")],
      headsUpWords(words),
      blocks.map((each) => (["apps", "internet"] as const).map((voice) => headsUpNotices(each, EVENING, NY, voice, undefined, words).map(({ title, lateTitle, body }) => [title, lateTitle, body]))),
      blocks.map((each) => [false, true].map((recurs) => headsUpTimeline(each, EVENING, NY, recurs, words).map(({ title, line, name, short }) => [title, line, name, short]))),
      called(screenTime),
      [words.t("child.pickNone"), profileSummary({ mode: "block", counts: some }, words), profileSummary({ mode: "allowOnly", counts: some }, words)],
      [profileWhen({ ruleIds: [] }, [], words), profileWhen({ ruleIds: ["a"] }, [{ id: "a", name: "Dinner" }], words)],
      strings(deleteProfileConfirm({ name: "Homework", ruleIds: [] }, "Sam", [], words)),
      [[], ["Sam’s iPhone"], ["a", "b"]].map((phones) => settingsDevice("Sam", phones, words)),
      [addProfileWebsite(DRAFT, "nope", words).error, profileSettingsProblem({ webFilter: { kind: "only", domains: [] } }, words)],
      ROUTINE_PHONES.flatMap((phones) => [false, true].map((off) => card(phones, words, routine(["Bedtime", "Dinner"], ["Homework"]), off))).map(({ alerts, lines }) => [alerts.map(({ title, body }) => [title, body]), lines.map(({ text }) => text)]),
      (["apple", "wear"] as const).map((platform) => [watchNoun(platform, words), watchPhoneNoun(platform, words), watchAppCopy(platform, words), meWatchAppCopy(platform, words), watchCopy(platform, words)]),
      [watchGroupsLine([], false, words), watchGroupsLine([], true, words), watchGroupsLine(["A", "B", "C", "D", "E"], false, words)],
      housesCopy(words),
      houseLocationCopy(words),
      [houseName(null, words), houseAddedTitle("added", words), houseAddedTitle("already_paired", words), houseAddedNotice("added", null, words), houseAddedNotice("already_paired", null, words)],
      [setupSteps(words), setupActions(words), connectionCopy(words), words.t("child.setupScanNote"), words.t("child.setupCodeLabel"), words.t("child.setupVerifying"), words.t("child.setupCameraOff"), words.t("child.setupScanUnavailable")],
      (["pinned", "system"] as const).map((mode) => [
        pendingHouseholdSections(PENDING(mode), words).map((section) => [section.title, section.rows.map((row) => row.label)]),
        pendingHouseholdNote(PENDING(mode), words),
        trustExplanation(PENDING(mode), words),
      ]),
    ];
  }

  it("comes from the language files, but for names and the joins between whole sentences", () => {
    expect(strings(everything(MARKED)).map(unmarked)).toEqual(strings(everything()));
    const names = ["Bedtime", "Grounded", "Sam’s iPhone"];
    // Two whole sentences share a space, two facts a middle dot.
    const loose = strings(everything(MARKED)).filter((text) => ![...names, "", " ", " · "].includes(outsideMarks(text)));
    // The stray full stop `thingNote` has always begun with just before a window.
    expect([...new Set(loose.map(outsideMarks))]).toEqual([". "]);
  });

  it("keeps a block's name out of what is shown", () => {
    const [ending] = headsUpBlocks(me({ pause: { by: null, until: "2026-11-17T01:30:00Z" } }), EVENING);
    expect(ending).toMatchObject({ name: "Blocked", pause: true });
    const words = wordsWith({ dayPaused: "Gesperrt" });
    expect(JSON.stringify(headsUpNotices([ending!], EVENING, NY, "apps", undefined, words))).not.toContain("Blocked");
    expect(headsUpTimeline([ending!], EVENING, NY, false, words).map(({ title, line }) => [title, line]).flat().join(" ")).not.toContain("Blocked");
  });

  it("must be told the language", () => {
    const forgotten = () => {
      const story = tellDay({ windows: [] }, NOW, phoneVoice(ENGLISH), undefined, ENGLISH);
      // @ts-expect-error the language is required
      tellDay({ windows: [] }, NOW, phoneVoice(ENGLISH));
      // @ts-expect-error the language is required
      topAnswer(story);
      // @ts-expect-error the language is required
      thingNote(story);
      // @ts-expect-error the language is required
      headsUpTimeline([], EVENING, NY);
      // @ts-expect-error the language is required
      headsUpNotices([], EVENING, NY, "apps");
      // @ts-expect-error the language is required
      countsText({ apps: 1, categories: 0, websites: 0 });
      // @ts-expect-error the language is required
      watchAppCopy("apple");
      // @ts-expect-error the language is required
      watchGroupsLine([], false);
      // @ts-expect-error the language is required
      houseName(null);
      // @ts-expect-error the language is required
      setupSteps();
    };
    expect(forgotten).toBeTypeOf("function");
  });
});

describe("a child's routine and Screen Time settings", () => {
  it("says what is still on, by how many rules", () => {
    const line = (on: string[], lifted: string[]) => routineStillOnLine(routine(on, lifted), EVENING, NY, ENGLISH);
    expect(line(["Bedtime"], ["Homework"])).toBe("Homework paused. Bedtime is still on.");
    expect(line(["Bedtime", "Dinner"], ["Homework"])).toBe("Homework paused. Bedtime and Dinner are still on.");
    expect(line(["Bedtime", "Dinner", "Games"], ["Homework", "School"])).toBe("Homework and School paused. Bedtime, Dinner and Games are still on.");
    // Two rules of one name are one name, so one is still on.
    expect(line(["Bedtime", "Bedtime"], ["Homework"])).toBe("Homework paused. Bedtime is still on.");
    expect(line([], ["Homework"])).toBeNull();
    for (const name of ODD) expect(line([name], ["Homework"])).toBe(`Homework paused. ${name} is still on.`);
  });

  it("says when a phone last got the rules: today, yesterday, a weekday, a date", () => {
    const last = (appliedAt: string) => card([phone({ appliedAt, notices: "denied" })]).lines[0]?.text;
    const said = (when: string) => `Notifications from FamilyFi Me are off on Emma’s iPhone. It last got the rules ${when}, and gets changes when Emma opens the app.`;
    expect(last("2026-11-16T21:29:00Z")).toBe(said("at 4:29 PM"));
    expect(last("2026-11-15T21:29:00Z")).toBe(said("yesterday at 4:29 PM"));
    expect(last("2026-11-11T21:29:00Z")).toBe(said("on Wednesday at 4:29 PM"));
    expect(last("2026-10-12T20:29:00Z")).toBe(said("on October 12 at 4:29 PM"));
    expect(card([phone()], ENGLISH, routine(["Bedtime"]), true).lines[0]?.text).toBe(
      "Alerts are off in Settings. Emma’s iPhone last got the rules at 4:29 PM, and gets changes when Emma opens FamilyFi Me.",
    );
  });

  it("puts a phone's and a child's name in as they are typed", () => {
    for (const name of ODD) {
      const copy = screenTimeCopy(ENGLISH);
      expect(copy.routine.refusedTitle(name, name)).toBe(`${name} didn’t start on ${name}`);
      expect(copy.routine.unmatched(name)).toBe(`Doesn’t match ${name}’s phone. Choose apps again.`);
      expect(copy.profile.settings.note(settingsDevice(name, [], ENGLISH), name)).toBe(`These also change on ${name}’s device while ${name} is on, and go back when it ends.`);
      expect(copy.profile.websites.note(name)).toBe(`Safari and apps that show the web follow this while ${name} is on.`);
      expect(addProfileWebsite(DRAFT, name, ENGLISH).error).toBe(`“${name}” is not a website domain.`);
    }
  });

  it("names no profile while it has no name", () => {
    const { settings, websites } = screenTimeCopy(ENGLISH).profile;
    expect(settings.note("Emma’s devices", "")).toBe("These also change on Emma’s devices while this profile is on, and go back when it ends.");
    expect(websites.note("")).toBe("Safari and apps that show the web follow this while this profile is on.");
  });

  it("answers the server's two website errors as before", () => {
    const { websites } = screenTimeCopy(ENGLISH).profile;
    expect(websites.needed).toBe("Add at least one website.");
    expect(websites.tooMany).toBe("A profile can have up to 50 websites. Remove one to add another.");
  });
});
