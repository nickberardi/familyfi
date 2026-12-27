import { describe, expect, it } from "vitest";

import { tableFor } from "@/i18n/tables";
import { createWords } from "@/i18n/words";
import { localeFor } from "@/server/language";

describe("the language of a web request", () => {
  it("is the browser's, with its region, when FamilyFi offers it", () => {
    expect(localeFor("de-AT,de;q=0.9")).toBe("de-AT");
    expect(localeFor("de")).toBe("de");
    expect(localeFor("en-GB,de;q=0.9")).toBe("en-GB");
  });

  // Longer than any real tag, and than the 128 characters i18next takes.
  const overLong = (language: string) => language + "-abcdefgh".repeat(20);

  it("is English, with its words, when the browser asks for nothing FamilyFi has", () => {
    for (const header of ["nl", null, "*", ";;q=,<b>", overLong("en"), overLong("de")]) {
      const locale = localeFor(header);
      expect([header, locale]).toEqual([header, "en"]);
      // As the page makes them.
      expect([header, createWords(locale, tableFor(locale)).t("waits.forHour")]).toEqual([header, "For an hour"]);
    }
  });

  it("moves on from a tag that is too long to the next language", () => {
    expect(localeFor(`${overLong("en")}, de;q=0.5`)).toBe("de");
  });
});
