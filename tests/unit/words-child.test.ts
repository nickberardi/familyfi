import { describe, expect, it } from "vitest";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords } from "@/i18n/words";
import {
  alwaysWork,
  askLengthChoices,
  askLengthChosenLabel,
  askLengthRefusal,
  askLengths,
  askLengthShort,
  askLengthTitle,
  askNote,
  askOtherLength,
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
  cameraOff,
  connectionCopy,
  pairingCodeLabel,
  pendingHouseholdNote,
  pendingHouseholdSections,
  scanNote,
  scanUnavailable,
  scanVerifying,
  setupActions,
  setupSteps,
  trustExplanation,
} from "@/lib/companion-setup";
import { headsUpBlocks, headsUpNotices, headsUpTimeline, headsUpWords } from "@/lib/heads-up";
import { houseAddedNotice, houseAddedTitle, houseLocationCopy, houseName, housesCopy } from "@/lib/house-copy";
import { countsText, deleteProfileConfirm, noAppsYet, profileSummary, profileWhen, screenTimeCopy } from "@/lib/screen-time-profiles";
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

const me = (patch: Partial<GroupDay> = {}): GroupDay => ({ group: { id: "g1", name: "Emma" }, timezone: NY, pause: null, allowance: null, windows: [], alwaysOn: [], ...patch });
const bedtime = { ruleId: "r1", ruleName: "Nights", name: "Bedtime", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00", allowed: null };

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
      ["Paused until 5 PM", "Dad paused your apps."],
      ["Paused until 5 PM", "Dad paused your internet."],
      ["Blocked until 5 PM", "Dad paused it."],
    ]);
    expect(says(pausedBy()).map((top) => top.sentence)).toEqual(["Your apps are paused.", "Your internet is paused.", "It is blocked."]);
    expect(says(endedBy("Dad")).map((top) => top.sentence)).toEqual([
      "Dad unpaused your apps. Bedtime starts at 9 PM.",
      "Dad unpaused your internet. Bedtime starts at 9 PM.",
      "Dad unpaused it. Bedtime starts at 9 PM.",
    ]);
    expect(says(endedBy()).map((top) => top.sentence)).toEqual([
      "Your apps are unpaused. Bedtime starts at 9 PM.",
      "Your internet is unpaused. Bedtime starts at 9 PM.",
      "It is unblocked. Bedtime starts at 9 PM.",
    ]);
  });

  it("asks and answers in each voice", () => {
    const voices = Object.values(VOICES).map((voice) => voice(ENGLISH));
    expect(voices.map((voice) => voice.endAsk)).toEqual(["Ask to unpause", "Ask to unpause", "Ask to unblock"]);
    expect(voices.map((voice) => voice.endWaiting("5 PM"))).toEqual([
      "You asked to be unpaused at 5 PM. Waiting for an answer.",
      "You asked to be unpaused at 5 PM. Waiting for an answer.",
      "You asked to unblock it at 5 PM. Waiting for an answer.",
    ]);
    expect(voices.map((voice) => voice.endDone("Dad", "5 PM"))).toEqual(["Dad unpaused your apps at 5 PM.", "Dad unpaused your internet at 5 PM.", "Dad unblocked it at 5 PM."]);
    expect(voices.map((voice) => voice.endDone(undefined, "5 PM"))).toEqual(["Your apps were unpaused at 5 PM.", "Your internet was unpaused at 5 PM.", "It was unblocked at 5 PM."]);
  });

  it("shows a name a family typed as it is, in every sentence that holds one", () => {
    for (const name of ODD) {
      expect(told(pausedBy(name), NOW, "phone").top.sentence).toBe(`${name} paused your apps.`);
      expect(told(pausedBy(name), NOW, "phone").story.items[0]!.title).toBe(`Paused by ${name}`);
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
    expect(askLengthChosenLabel(90, ENGLISH)).toBe("Change length, 1 hour 30 minutes chosen");
    expect(askLengthRefusal(ENGLISH)).toBe("You can ask for 5 minutes to 4 hours.");
  });
});

describe("the heads-up", () => {
  const paused = me({ pause: { by: "Dad", since: "2026-11-17T00:00:00Z", until: "2026-11-17T01:30:00Z" } });

  it("names a pause in the language shown, though its block keeps one name", () => {
    const other = wordsWith({ dayPaused: "Pausiert", headsUpShortPauseEnds: "Pause endet in" });
    const blocks = headsUpBlocks(paused, EVENING, 1);
    expect(blocks[0]).toMatchObject({ name: "Paused", pause: true });
    expect(headsUpTimeline(blocks, EVENING, NY, undefined, other)[0]).toMatchObject({ title: "Pausiert", name: "Pausiert", short: "Pause endet in" });
  });

  it("titles a late notice by the clock and a widget's one line whole", () => {
    const blocks = headsUpBlocks(me({ windows: [bedtime] }), EVENING, 1);
    expect(headsUpNotices(blocks, EVENING, NY, "apps", undefined, ENGLISH).map((notice) => notice.lateTitle)).toEqual(["Bedtime starts at 9 PM", "Bedtime ends at 7 AM"]);
    expect(headsUpTimeline(blocks, EVENING, NY, undefined, ENGLISH).map((entry) => entry.short)).toEqual(["Bedtime starts in", "Bedtime ends in", "Not blocked · Nothing planned"]);
    const pause = headsUpBlocks(paused, EVENING, 1);
    expect(headsUpNotices(pause, EVENING, NY, "apps", undefined, ENGLISH).map((notice) => notice.lateTitle)).toEqual(["Your pause ends at 8:30 PM"]);
    expect(headsUpTimeline(pause, EVENING, NY, undefined, ENGLISH)[0]!.short).toBe("Your pause ends in");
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
      Object.entries(copy).map(([key, value]) => (typeof value === "function" ? value(key === "summary" ? some : "Sam") : value && typeof value === "object" ? called(value as Record<string, unknown>) : value));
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
      [askLengthChosenLabel(90, words), askLengthRefusal(words), askLengthTitle(words), askOtherLength(words), alwaysWork(words)],
      headsUpWords(words),
      blocks.map((each) => (["apps", "internet"] as const).map((voice) => headsUpNotices(each, EVENING, NY, voice, undefined, words).map(({ title, lateTitle, body }) => [title, lateTitle, body]))),
      blocks.map((each) => [false, true].map((recurs) => headsUpTimeline(each, EVENING, NY, recurs, words).map(({ title, line, name, short }) => [title, line, name, short]))),
      called(screenTime),
      [noAppsYet(words), profileSummary({ mode: "block", counts: some }, words), profileSummary({ mode: "allowOnly", counts: some }, words)],
      [profileWhen({ ruleIds: [] }, [], words), profileWhen({ ruleIds: ["a"] }, [{ id: "a", name: "Dinner" }], words)],
      strings(deleteProfileConfirm({ name: "Homework", ruleIds: [] }, "Sam", [], words)),
      (["apple", "wear"] as const).map((platform) => [watchNoun(platform, words), watchPhoneNoun(platform, words), watchAppCopy(platform, words), meWatchAppCopy(platform, words), watchCopy(platform, words)]),
      [watchGroupsLine([], false, words), watchGroupsLine([], true, words), watchGroupsLine(["A", "B", "C", "D", "E"], false, words)],
      housesCopy(words),
      houseLocationCopy(words),
      [houseName(null, words), houseAddedTitle("added", words), houseAddedTitle("already_paired", words), houseAddedNotice("added", null, words), houseAddedNotice("already_paired", null, words)],
      [setupSteps(words), setupActions(words), connectionCopy(words), scanNote(words), pairingCodeLabel(words), scanVerifying(words), cameraOff(words), scanUnavailable(words)],
      (["pinned", "system"] as const).map((mode) => [
        pendingHouseholdSections(PENDING(mode), words).map((section) => [section.title, section.rows.map((row) => row.label)]),
        pendingHouseholdNote(PENDING(mode), words),
        trustExplanation(PENDING(mode), words),
      ]),
    ];
  }

  it("comes from the language files, but for names and the joins between whole sentences", () => {
    expect(strings(everything(MARKED)).map(unmarked)).toEqual(strings(everything()));
    const names = ["Bedtime", "Grounded"];
    // Two whole sentences share a space, two facts a middle dot.
    const loose = strings(everything(MARKED)).filter((text) => ![...names, "", " ", " · "].includes(outsideMarks(text)));
    // The stray full stop `thingNote` has always begun with just before a window.
    expect([...new Set(loose.map(outsideMarks))]).toEqual([". "]);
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
