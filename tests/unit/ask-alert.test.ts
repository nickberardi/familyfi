import { describe, expect, it } from "vitest";

import { ENGLISH } from "@/i18n/english";
import { LANGUAGES } from "@/i18n/languages";
import { wordsFor } from "@/i18n/tables";
import { askCard } from "@/lib/ask-alert";

import vectors from "../fixtures/ask-card-vectors.json";

describe("a child's ask, held open on a parent's iPhone", () => {
  // The app restates askCard in Swift and replays these (familyfi-mobile tests/watch).
  it.each(vectors.cards)("$name", ({ data, timeZone, now, card, texts }) => {
    expect(askCard(data as Parameters<typeof askCard>[0], timeZone, new Date(now), ENGLISH)).toEqual(card);
    expect(["en", ...Object.keys(texts)]).toEqual(LANGUAGES.map(({ tag }) => tag));
    for (const [language, text] of Object.entries(texts)) {
      expect(askCard(data as Parameters<typeof askCard>[0], timeZone, new Date(now), wordsFor(language, false)), language).toEqual(text);
    }
  });

  it("counts a yes from the window's start, before it starts too", () => {
    const start = Date.parse("2026-11-22T02:00:00Z");
    const before = askCard({ n: "Emma", a: "rule", r: "Bedtime", m: 30, w: start / 1000 }, "America/New_York", new Date(start - 3 * 60_000), ENGLISH);
    expect(before).toMatchObject({ line: "Bedtime starts at 9 PM", body: "Yes lifts all of Bedtime for Emma until 9:30 PM.", allow: "Allow 30 minutes" });
  });

  it("leaves the yes to the app when it can't say what it gives", () => {
    // An older server sends no window start; an older FamilyFi Me sends no length.
    expect(askCard({ n: "Emma", a: "rule", r: "Bedtime", m: 30 }, "UTC", new Date(), ENGLISH)).toMatchObject({ line: "Bedtime", allow: null, body: "Open FamilyFi to answer." });
    expect(askCard({ n: "Emma", a: "pause" }, "UTC", new Date(), ENGLISH)).toMatchObject({ asked: null, allow: null });
  });
});
