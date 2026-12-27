import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prefersHour12 } from "@/i18n/format";
import { say } from "@/i18n/message";
import { wordsFor } from "@/i18n/tables";
import { ApiError, jsonCaughtError, jsonError, jsonText, jsonWithETag } from "@/server/http";
import { currentWords, withRequestWords, wordsForRequest } from "@/server/language";

const ask = (language?: string, path = "/api/v1/groups", headers: Record<string, string> = {}) =>
  new Request(`http://x${path}`, { headers: { ...headers, ...(language ? { "accept-language": language } : {}) } });
const known = { key: "errors.jsonBody" } as const;
const hour = say("waits.forHour");

// German is still a draft, offered outside production.
beforeEach(() => void vi.stubEnv("FAMILYFI_MODE", "test"));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("an answer's language", () => {
  it("writes an error in English when the request names no language", async () => {
    const response = jsonError(ask(), 400, "invalid_json", known);
    expect((await response.json()).error.message).toBe("Request body must be JSON.");
    expect(response.headers.get("content-language")).toBe("en");
    expect(response.headers.get("vary")).toBe("Accept-Language");
  });

  it("writes an error, its values and its link in the language asked for", async () => {
    const german = jsonError(ask("de-AT"), 400, "invalid_json", known);
    expect(german.headers.get("content-language")).toBe("de-AT");
    expect(german.headers.get("vary")).toContain("Accept-Language");
    expect((await jsonError(ask("de"), 400, "x", hour, { link: { label: hour, url: "https://x" } }).json()).error).toEqual({
      code: "x",
      message: "Für eine Stunde",
      link: { label: "Für eine Stunde", url: "https://x" },
    });
    // Text that isn't FamilyFi's is sent as it is.
    expect((await jsonError(ask("de"), 400, "x", "api.err.Invalid").json()).error.message).toBe("api.err.Invalid");
  });

  it("reads as English for a language it doesn't have, or a header it can't read", () => {
    for (const odd of ["*", "x".repeat(9000), ";;q=2", "nl"]) expect(jsonError(ask(odd), 400, "x", known).headers.get("content-language")).toBe("en");
    // Tags that look right and that `Intl` refuses.
    expect(jsonError(ask("de-a1"), 400, "x", known).headers.get("content-language")).toBe("de");
    expect(jsonError(ask("en-a1"), 400, "x", known).headers.get("content-language")).toBe("en");
  });

  it("keeps a thrown refusal's own message English, and answers it in the request's language", async () => {
    const refusal = new ApiError(409, "x", hour);
    expect(refusal.message).toBe("For an hour");
    const response = jsonCaughtError(ask("de"), refusal);
    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toBe("Für eine Stunde");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(jsonCaughtError(ask("de"), new Error("disk")).headers.get("content-language")).toBe("de");
    // Known by its name, as a second copy of the module makes it, and it still says what is wrong.
    const mismatch = Object.assign(new Error("Household.area is missing."), { name: "SchemaMismatchError" });
    expect((await jsonCaughtError(ask(), mismatch).json()).error).toEqual({ code: "schema_mismatch", message: "Household.area is missing." });
  });

  it("says the language of a success, whatever else its headers hold", () => {
    const response = jsonText(ask("en-GB"), { ok: true }, { status: 201, headers: { "cache-control": "no-store" } });
    expect(response.status).toBe(201);
    expect(Object.fromEntries(response.headers)).toMatchObject({ "content-language": "en-GB", vary: "Accept-Language", "cache-control": "no-store" });
  });

  it("gives a 304 the headers of its 200", () => {
    const first = jsonWithETag(ask("de"), { text: "x" });
    const again = jsonWithETag(ask("de", undefined, { "if-none-match": first.headers.get("etag")! }), { text: "x" });
    expect(again.status).toBe(304);
    for (const name of ["content-language", "vary", "etag", "cache-control"]) expect(again.headers.get(name), name).toBe(first.headers.get(name));
    expect(first.headers.get("vary")).toBe("Authorization, Cookie, Accept-Language");
  });

  it("answers assistants in English, with neither header", async () => {
    for (const path of ["/api/v1/mcp", "/api/v1/oauth/token"]) {
      const response = jsonError(ask("de", path), 400, "x", hour);
      expect((await response.json()).error.message).toBe("For an hour");
      expect(response.headers.has("content-language")).toBe(false);
      expect(response.headers.has("vary")).toBe(false);
    }
  });
});

describe("a request's words", () => {
  it("are on the clock its language uses", () => {
    for (const locale of ["en", "en-US"]) expect(prefersHour12(locale), locale).toBe(true);
    for (const locale of ["de", "en-GB", "en-DE"]) expect(prefersHour12(locale), locale).toBe(false);
    expect(wordsForRequest(ask()).hour12).toBe(true);
    expect(wordsForRequest(ask("en-GB"))).toMatchObject({ locale: "en-GB", hour12: false });
    expect(wordsForRequest(ask("de"))).toMatchObject({ locale: "de", hour12: false });
  });

  it("stay each request's own while two are answered at once", async () => {
    let german!: () => void;
    let english!: () => void;
    const germanWaits = new Promise<void>((resolve) => (german = resolve));
    const englishWaits = new Promise<void>((resolve) => (english = resolve));
    const read = async (gate: Promise<void>) => {
      const before = currentWords().locale;
      await gate;
      return [before, currentWords().locale, currentWords().t("waits.forHour")];
    };
    const answers = [withRequestWords(ask("de"), () => read(germanWaits)), withRequestWords(ask("en-GB"), () => read(englishWaits))];
    // Each goes on after the other has started, and the second to start finishes first.
    english();
    expect(await answers[1]).toEqual(["en-GB", "en-GB", "For an hour"]);
    german();
    expect(await answers[0]).toEqual(["de", "de", "Für eine Stunde"]);
  });

  it("are English for an assistant's request, whatever it asks for", async () => {
    expect(await withRequestWords(ask("de", "/api/v1/mcp"), async () => currentWords().locale)).toBe("en");
  });

  it("can't be read outside a request; production logs that and writes English", async () => {
    expect(() => currentWords()).toThrow("currentWords() was called outside a request");
    await withRequestWords(ask("de"), async () => undefined);
    expect(() => currentWords()).toThrow("currentWords() was called outside a request");
    vi.stubEnv("NODE_ENV", "production");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(currentWords().locale).toBe("en");
    expect(logged).toHaveBeenCalledOnce();
  });

  it("are made once for each language, whatever regions requests name", () => {
    const { t } = wordsFor("de");
    for (const region of ["AA", "AB", "AC", "ZZ"]) expect(wordsFor(`de-${region}`, false).t).toBe(t);
    // One it doesn't have shares English, so it keeps nothing for it.
    for (const locale of ["nl", "xx", "*", "nl-NL"]) expect(wordsFor(locale).t).toBe(wordsFor("en").t);
  });
});
