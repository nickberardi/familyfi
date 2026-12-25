import { describe, expect, it } from "vitest";
import { wordsFor } from "@/i18n/tables";
import { lengthText, minutesText } from "@/lib/lengths";
import { askWaitChoices, askWaitLabel } from "@/lib/wait-copy";
import { vectors } from "../fixtures/length-vectors.json";

const de = wordsFor("de");
const functions = { minutesText, lengthText };

describe("lengths of time", () => {
  it.each(vectors)("$language $fn($minutes) is $expected", ({ language, fn, minutes, expected }) => {
    expect(functions[fn as keyof typeof functions](minutes, wordsFor(language))).toBe(expected);
  });

  it("is English when no words are given", () => {
    expect(minutesText(90)).toBe("1 hour 30 minutes");
    expect(lengthText(90)).toBe("1 hour 30 minutes more");
  });

  it("stays English when passed straight to map, which hands over the index too", () => {
    expect([1, 90].map(minutesText)).toEqual(["1 minute", "1 hour 30 minutes"]);
    expect([1, 90].map(lengthText)).toEqual(["1 more minute", "1 hour 30 minutes more"]);
  });

  it("says nothing for no time", () => {
    expect(minutesText(0)).toBe("");
  });
});

describe("the asks card's waits", () => {
  it("reads in the language given", () => {
    expect(askWaitChoices("ahead", 5, de).map((c) => c.label)).toEqual(["Aus", "2 Minuten vorher", "5 Minuten vorher", "10 Minuten vorher", "15 Minuten vorher"]);
    expect(askWaitLabel(0, "wait", de)).toBe("Sofort");
    expect(askWaitLabel(60, "wait", de)).toBe("Nach einer Stunde");
    expect(askWaitLabel(1440, "timeout", de)).toBe("Für einen Tag");
  });
});
