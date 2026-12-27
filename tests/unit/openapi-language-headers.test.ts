/** The check every integration test's answers go through: each language header is sent exactly where the contract lists it. */
import { describe, expect, it } from "vitest";
import { assertLanguageHeaders, languageHeaderProblems } from "../helpers/openapi-responses";

const LANGUAGE = { "content-language": "de" };
const VARY = { vary: "Authorization, Cookie, Accept-Language" };
const answer = (headers: Record<string, string>, status = 200) => new Response(null, { status, headers });
const ask = (path: string) => new Request(`https://familyfi.test${path}`);
const check = (method: string, path: string, response: Response, query = "") => () => assertLanguageHeaders(method, path, response, ask(path + query));

describe("the language headers of an answer", () => {
  it("passes both where they are documented, and neither where they are not", () => {
    expect(check("GET", "/api/v1/sync", answer({ ...LANGUAGE, ...VARY }))).not.toThrow();
    expect(check("GET", "/api/v1/sync", answer({ ...LANGUAGE, ...VARY }, 401))).not.toThrow();
    expect(check("POST", "/api/v1/auth/login", answer({ vary: "Cookie" }))).not.toThrow();
  });

  it("refuses an answer that sends only one of them", () => {
    expect(check("POST", "/api/v1/auth/login", answer(LANGUAGE))).toThrow("Content-Language is sent but not documented");
    expect(check("POST", "/api/v1/auth/login", answer(VARY))).toThrow("Vary: Accept-Language is sent but not documented");
    expect(check("GET", "/api/v1/sync", answer(LANGUAGE))).toThrow("Vary: Accept-Language is documented but not sent");
    expect(check("GET", "/api/v1/sync", answer(VARY))).toThrow("Content-Language is documented but not sent");
  });

  it("refuses a document that lists only one of them", () => {
    expect(languageHeaderProblems({ Vary: {} }, answer({ ...LANGUAGE, ...VARY }))).toEqual(["Content-Language is sent but not documented"]);
    expect(languageHeaderProblems({ "Content-Language": {} }, answer({}))).toEqual(["Content-Language is documented but not sent"]);
  });

  it("lets only health's 200 without the gateway leave them out", () => {
    const health = "/api/v1/health";
    expect(check("GET", health, answer({}))).not.toThrow();
    expect(check("GET", health, answer({}), "?gateway=true")).toThrow("documented but not sent");
    expect(check("GET", health, answer({}, 401), "?gateway=true")).toThrow("documented but not sent");
    expect(check("GET", health, answer({ ...LANGUAGE, ...VARY }))).toThrow("sent but not documented");
  });
});
