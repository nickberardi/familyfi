import { describe, expect, it } from "vitest";
import { chooseLocale, LANGUAGES, parseAcceptLanguage } from "@/i18n/languages";

describe("languages", () => {
  it.each(LANGUAGES)("names $tag in itself", ({ tag, name }) => {
    const own = new Intl.DisplayNames([tag], { type: "language" }).of(tag)!;
    expect(name).toBe(own[0]!.toLocaleUpperCase(tag) + own.slice(1));
  });

  it("chooses the first preferred language that is offered, keeping its region", () => {
    expect(chooseLocale(["nl", "de-AT", "en"])).toBe("de-AT");
    expect(chooseLocale(["de-at"])).toBe("de-AT");
    expect(chooseLocale(["nl"])).toBe("en");
    expect(chooseLocale([])).toBe("en");
    expect(chooseLocale(["*", "", "de_AT"])).toBe("en");
  });

  it("drops a tag's extensions, which say nothing about wording", () => {
    expect(parseAcceptLanguage("de-DE-u-co-phonebk, de-t-en;q=0.9, de-x-AB;q=0.8")).toEqual(["de-DE", "de", "de"]);
  });

  it("reads Accept-Language by weight", () => {
    expect(parseAcceptLanguage("en;q=0.5, de-AT, fr;q=0.8")).toEqual(["de-AT", "fr", "en"]);
    expect(parseAcceptLanguage("DE-at;Q=1.0,en-gb;q=0.9")).toEqual(["de-AT", "en-GB"]);
    expect(parseAcceptLanguage("de;q=2, en")).toEqual(["en"]);
    for (const bad of [null, "", "*", ";;q=x", "<script>", "de;q=0"])
      expect(parseAcceptLanguage(bad)).toEqual([]);
  });
});
