import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import displayVectors from "../fixtures/display-vectors.json";
import { DayPicker } from "@/components/ui/DayPicker";
import { compareNames, dateLocale, dayText, listText, weekdayName } from "@/i18n/format";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords, type Words } from "@/i18n/words";
import { useWords, WordsProvider } from "@/i18n/WordsProvider";
import { askCard } from "@/lib/ask-alert";
import { askNote, phoneVoice, tellDay, thingNote, thingTile, topAnswer } from "@/lib/child-day";
import { formatClock, zonedFormat, zonedParts } from "@/lib/clock";
import { byDeviceName } from "@/lib/device-assign";
import { daysLabel, formatHhmm, relativeDayLabel, windowTimes } from "@/lib/display";
import { replay, RUNNERS, type VectorFile } from "@/lib/display-vectors";
import { headsUpNotices, headsUpTimeline } from "@/lib/heads-up";
import { customPauseLabel } from "@/lib/pause-sheet";
import { formatLogWhen } from "@/lib/sync-copy";
import { probeScheduleWhen, resolverScheduleLine } from "@/lib/upstream";

const PHONE_VOICE = phoneVoice(ENGLISH);

const table = tableFor("en");
const day24 = createWords("en", table, false);
const german = createWords("de", { ...table, time: { ...table.time, today: "heute", tomorrow: "morgen", listAnd: "{{items}} und {{last}}" } }, false);
const NY = "America/New_York";

function inWords(words: { locale: string; hour12?: boolean }, children: ReactNode) {
  const props = { locale: words.locale, table, hour12: words.hour12, children };
  return createElement(WordsProvider, props);
}

describe("clock times", () => {
  it("says a rule's time on either clock", () => {
    const times = ["20:00", "07:05", "00:00", "12:00", "00:30", "23:59", "nope"];
    expect(times.map((time) => formatHhmm(time, ENGLISH))).toEqual(["8 PM", "7:05 AM", "12 AM", "12 PM", "12:30 AM", "11:59 PM", "nope"]);
    expect(times.map((time) => formatHhmm(time, day24))).toEqual(["20:00", "07:05", "00:00", "12:00", "00:30", "23:59", "nope"]);
    expect(windowTimes("21:30", "06:45", ENGLISH)).toBe("9:30 PM–6:45 AM");
    expect(windowTimes("21:30", "06:45", day24)).toBe("21:30–06:45");
  });

  it("says an instant's time on either clock, midnight as 00:00", () => {
    const midnight = new Date("2026-12-26T05:00:00Z");
    expect(formatClock(midnight, NY, ENGLISH)).toBe("12:00 AM");
    expect(formatClock(midnight, NY, day24)).toBe("00:00");
    expect(formatClock(new Date("2026-12-26T12:05:00Z"), NY, day24)).toBe("07:05");
    expect(formatClock(new Date("2026-12-26T17:00:00Z"), NY, ENGLISH)).toBe("12:00 PM");
  });

  it("dates the sync log on either clock", () => {
    const iso = "2026-12-26T05:05:00Z";
    expect(formatLogWhen(iso, NY, ENGLISH)).toBe(
      new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: NY }).format(new Date(iso)),
    );
    expect(formatLogWhen(iso, NY, day24)).toBe("Dec 26, 00:05");
    expect(formatLogWhen(iso, NY, german)).toBe("26. Dez., 00:05");
    // A German reader with a 12-hour clock has one everywhere.
    expect(formatLogWhen(iso, NY, createWords("de", table))).toMatch(/12:05\sAM$/);
  });

  it("keeps one format for each language, clock and zone", () => {
    const options: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
    const first = zonedFormat(options, NY, ENGLISH);
    expect(zonedFormat(options, NY, ENGLISH)).toBe(first);
    expect(zonedFormat(options, NY, day24)).not.toBe(first);
    expect(zonedFormat(options, NY, german)).not.toBe(zonedFormat(options, NY, day24));
  });

  it("reads a clock the same whatever language is shown", () => {
    expect(zonedParts(new Date("2026-01-15T23:30:00Z"), "Europe/Berlin")).toEqual({ year: 2026, month: 1, day: 16, weekday: 5, hour: 0, minute: 30 });
    expect(zonedParts(new Date("2026-07-15T21:05:00Z"), "Europe/Berlin")).toEqual({ year: 2026, month: 7, day: 15, weekday: 3, hour: 23, minute: 5 });
  });

  it("reaches the sentences that hold a time", () => {
    const custom = { kind: "until", clock: "21:05" } as const;
    expect([customPauseLabel(custom, ENGLISH), customPauseLabel(custom, day24)]).toEqual(["Until 9:05 PM", "Until 21:05"]);

    const from = new Date("2026-12-26T02:00:00Z");
    const to = new Date("2026-12-26T12:00:00Z");
    const bedtime = { name: "Bedtime", pause: false, endName: "Bedtime", endPause: false, switchAt: null, from, to, afterExtraTime: false };
    const before = new Date("2026-12-26T01:00:00Z");
    expect(headsUpTimeline([bedtime], before, NY, false, day24).map((entry) => entry.line)).toEqual(["Starts at 21:00", "Ends at 07:00", "Nothing planned"]);
    expect(headsUpNotices([bedtime], before, NY, "apps", 5, day24).map((notice) => notice.lateTitle)).toEqual(["Bedtime starts at 21:00", "Bedtime ends at 07:00"]);

    const asked = askCard({ n: "Emma", a: "rule", r: "Bedtime", m: 30, w: from.getTime() / 1000 }, NY, before, day24);
    expect(asked).toMatchObject({ line: "Bedtime starts at 21:00", body: "Yes lifts all of Bedtime for Emma until 21:30." });
  });

  it("leaves out today, in any language, when it says what is next for the family", () => {
    const { input } = (displayVectors as unknown as VectorFile).vectors.find(({ fn, expected }) => fn === "familyTimeline" && /"Starts at /.test(JSON.stringify(expected)))!;
    const told = JSON.stringify(RUNNERS.familyTimeline!(input, german));
    expect(told).toMatch(/"Starts at \d\d:\d\d/);
    expect(told).not.toContain("heute");
  });

  it("tells a child's day on a 24-hour clock", () => {
    const windows = [{ label: "Homework", from: 15 * 60, to: 18 * 60 }, { label: "Bedtime", from: 21 * 60, to: 31 * 60 }];
    for (const hour of [1, 9, 16, 19, 22]) {
      const day = { windows, ...(hour === 9 ? { pause: { by: "Dad", from: 8 * 60, to: 10 * 60 } } : {}) };
      const told = (words = ENGLISH) => {
        const story = tellDay(day, hour * 60, PHONE_VOICE, undefined, words);
        return JSON.stringify([story, topAnswer(story, words), thingTile(story, words), thingNote(story, words), askNote(story, words)]);
      };
      expect(told(ENGLISH)).toMatch(/\d [AP]M/);
      expect(told(day24)).not.toMatch(/\d [AP]M/);
      expect(told(day24)).toMatch(/\d\d:\d\d/);
    }
  });
});

describe("days", () => {
  it("labels the days a window starts on", () => {
    const sets = [[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [0, 1, 2, 3, 4], [0, 6], [5, 6], [3, 0], [], [2, 9]];
    expect(sets.map((days) => daysLabel(days, ENGLISH))).toEqual(["Every day", "Mon–Fri", "Sun–Thu", "Weekends", "Fri–Sat", "Sun, Wed", "", "Tue"]);
    expect(daysLabel([1, 2, 3, 4, 5], german)).toBe("Mo–Fr");
  });

  it("names a weekday in the language", () => {
    const week = [0, 1, 2, 3, 4, 5, 6];
    expect(week.map((day) => weekdayName(day, "short", ENGLISH))).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(week.map((day) => weekdayName(day, "long", ENGLISH))).toEqual(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
    expect(weekdayName(3, "long", german)).toBe("Mittwoch");
  });

  it("says today, tomorrow or the weekday", () => {
    const now = new Date("2026-12-25T17:00:00Z");
    const days = ["2026-12-26T04:00:00Z", "2026-12-26T06:00:00Z", "2026-12-28T17:00:00Z"].map((iso) => new Date(iso));
    expect(days.map((day) => relativeDayLabel(day, NY, now, ENGLISH))).toEqual(["today", "tomorrow", "Mon"]);
    expect(days.map((day) => relativeDayLabel(day, NY, now, german))).toEqual(["heute", "morgen", "Mo"]);
  });

  it("says when the DNS check runs", () => {
    expect([[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [6, 0], [3, 1]].map((days) => probeScheduleWhen(days, ENGLISH))).toEqual(["Daily", "Weekdays", "Weekends", "Monday, Wednesday"]);
    const resolver = { probeEnabled: true, probeDays: [1, 3], probeTime: "03:00", nextRunAt: null };
    expect(resolverScheduleLine(resolver, NY, new Date(), german)).toBe("Montag, Mittwoch at 03:00");
  });

  it("draws the day picker in the page's language", () => {
    const labels = (words: Words) => {
      const picker = createElement(DayPicker, { days: [1], onToggle: () => {} });
      const html = renderToString(inWords(words, picker));
      return [...html.matchAll(/<button[^>]*aria-label="(\w+)"[^>]*>(\w)</g)].map((match) => `${match[1]} ${match[2]}`);
    };
    expect(labels(ENGLISH)).toEqual(["Sunday S", "Monday M", "Tuesday T", "Wednesday W", "Thursday T", "Friday F", "Saturday S"]);
    expect(labels(german)).toEqual(["Sonntag S", "Montag M", "Dienstag D", "Mittwoch M", "Donnerstag D", "Freitag F", "Samstag S"]);
  });

  it("dates a day as English always has, and in another language's order", () => {
    // No zone: noon where the test runs, since `dayText` dates a day where the reader is.
    const iso = "2026-12-25T12:00:00";
    expect(dayText(iso, ENGLISH)).toBe(new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
    expect(dayText(iso, german)).toBe("25. Dez. 2026");
  });

  it("dates a day in the device's own English on an English page, and never in its other language", () => {
    const iso = "2026-12-25T12:00:00";
    const on = (locale: string) => {
      const device = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ locale } as Intl.ResolvedDateTimeFormatOptions);
      try {
        return [dayText(iso, ENGLISH), dayText(iso, german)];
      } finally {
        device.mockRestore();
      }
    };
    expect(on("en-US")).toEqual(["Dec 25, 2026", "25. Dez. 2026"]);
    expect(on("en-GB")).toEqual(["25 Dec 2026", "25. Dez. 2026"]);
    expect(on("de-DE")).toEqual(["Dec 25, 2026", "25. Dez. 2026"]);
    expect(on("fr-FR")).toEqual(["Dec 25, 2026", "25. Dez. 2026"]);
  });
});

describe("lists and sorting", () => {
  it("joins names, however many, keeping each as typed", () => {
    const names = ["Video", "Gaming", "Social"];
    expect([0, 1, 2, 3].map((count) => listText(names.slice(0, count), ENGLISH))).toEqual(["", "Video", "Video and Gaming", "Video, Gaming and Social"]);
    expect(listText(names, german)).toBe("Video, Gaming und Social");
    expect(listText(["{{last}}", "$t(time.today)", "$& 50%"], ENGLISH)).toBe("{{last}}, $t(time.today) and $& 50%");
  });

  it("sorts names in the language's order", () => {
    expect(["b", "Ä", "a", "Z"].sort(compareNames(german))).toEqual(["a", "Ä", "b", "Z"]);
    const devices = ["Öl", "Zug"].map((name) => ({ name, hostname: null, mac: name }));
    const swedish = createWords("sv", table);
    expect([...devices].sort((a, b) => byDeviceName(a, b, ENGLISH)).map((device) => device.name)).toEqual(["Öl", "Zug"]);
    expect([...devices].sort((a, b) => byDeviceName(a, b, swedish)).map((device) => device.name)).toEqual(["Zug", "Öl"]);
  });

  it("writes dates in American English for every English", () => {
    expect(["en", "en-GB", "EN-au"].map((locale) => dateLocale(createWords(locale, table)))).toEqual(["en-US", "en-US", "en-US"]);
    expect(dateLocale(createWords("de-AT", table))).toBe("de-AT");
  });
});

describe("formats kept for reuse", () => {
  const OPTIONS: Intl.DateTimeFormatOptions = { hour: "numeric" };
  const tagged = (locale: string): Words => ({ ...german, locale });
  /** Tags `Intl` takes and nobody speaks, as a request could send one after another. */
  const madeUp = Array.from({ length: 300 }, (_, index) => tagged(`de-x${String(index).padStart(4, "0")}`));

  it("are not kept for every tag a request makes up", () => {
    const first = zonedFormat(OPTIONS, NY, tagged("de-AT"));
    expect(zonedFormat(OPTIONS, NY, tagged("de-AT"))).toBe(first);
    for (const words of madeUp) zonedFormat(OPTIONS, NY, words);
    expect(zonedFormat(OPTIONS, NY, tagged("de-AT"))).not.toBe(first);

    const made = vi.spyOn(Intl, "DateTimeFormat");
    try {
      const makes = (work: () => void) => {
        const before = made.mock.calls.length;
        work();
        return made.mock.calls.length - before;
      };
      weekdayName(1, "long", tagged("de-CH"));
      expect(makes(() => weekdayName(1, "long", tagged("de-CH")))).toBe(0);
      for (const words of madeUp) weekdayName(1, "long", words);
      expect(makes(() => expect(weekdayName(1, "long", tagged("de-CH"))).toBe("Montag"))).toBe(1);
    } finally {
      made.mockRestore();
    }
  });
});

describe("the words a screen draws in", () => {
  it("carries the clock", () => {
    expect([ENGLISH.hour12, day24.hour12, createWords("", table, false).hour12]).toEqual([true, false, false]);
  });

  it("gives a provider's clock to what is inside it", () => {
    const Time = () => createElement("p", null, formatHhmm("20:00", useWords()));
    const draw = (hour12?: boolean) => renderToString(inWords({ locale: "en", hour12 }, createElement(Time)));
    expect([draw(), draw(true), draw(false)]).toEqual(["<p>8 PM</p>", "<p>8 PM</p>", "<p>20:00</p>"]);
  });
});

describe("the display vectors on a 24-hour clock", () => {
  const { vectors } = displayVectors as unknown as VectorFile;

  it("write no AM or PM anywhere", () => {
    // What a vector is given may hold one, such as a rule named "9 PM".
    const typed = (input: unknown) => /\d [AP]M\b/.test(JSON.stringify(input));
    const timed = vectors.filter((vector) => /\d [AP]M\b/.test(JSON.stringify(vector.expected ?? "")) && !typed(vector.input));
    expect(timed.length).toBeGreaterThan(50);
    const left = timed
      .map((vector) => ({ vector, outcome: replay(vector, () => null, day24) }))
      .filter(({ outcome }) => outcome.status !== "fail" || /\d [AP]M\b|threw|no runner/.test(JSON.stringify(outcome.actual)))
      .map(({ vector }) => `${vector.fn} / ${vector.name}`);
    expect(left).toEqual([]);
  });

  it("are English on a 12-hour clock unless told otherwise", () => {
    const clock = vectors.find((vector) => vector.fn === "formatHhmm")!;
    expect(replay(clock, undefined, ENGLISH).status).toBe("pass");
    expect(replay(clock, () => "not here", ENGLISH)).toMatchObject({ status: "skip", reason: "not here" });
  });
});
