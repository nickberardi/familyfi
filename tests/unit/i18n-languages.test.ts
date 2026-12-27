import { describe, expect, it } from "vitest";
import { chooseLocale, LANGUAGES, offeredLanguages, parseAcceptLanguage } from "@/i18n/languages";

describe("languages", () => {
  it("offers drafts only in development", () => {
    expect(LANGUAGES).toEqual([
      { tag: "en", name: "English", status: "released" },
      { tag: "de", name: "Deutsch", status: "draft" },
      { tag: "fr", name: "Français", status: "draft" },
      { tag: "es", name: "Español", status: "draft" },
      { tag: "it", name: "Italiano", status: "draft" },
    ]);
    expect(offeredLanguages(true)).toEqual(["en", "de", "fr", "es", "it"]);
    expect(offeredLanguages(false)).toEqual(["en"]);
  });

  it("chooses the first preferred language that is offered, keeping its region", () => {
    expect(chooseLocale(["nl", "de-AT", "en"], ["en", "de"])).toBe("de-AT");
    expect(chooseLocale(["de-at"], ["en", "de"])).toBe("de-AT");
    expect(chooseLocale(["de-DE"], ["en"])).toBe("en");
    expect(chooseLocale([], ["en", "de"])).toBe("en");
    expect(chooseLocale(["*", "", "de_AT"], ["en", "de"])).toBe("en");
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
