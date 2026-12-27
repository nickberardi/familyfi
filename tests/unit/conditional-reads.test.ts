import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { etagMatches, jsonWithETag } from "@/server/http";

// Parsed once here, outside a test's 5 seconds: the contract takes that long on a busy machine.
const spec = parse(readFileSync(path.join(process.cwd(), "openapi/familyfi.v1.yaml"), "utf8")) as {
  paths: Record<string, { get?: { responses?: Record<string, unknown> } }>;
};

const get = (headers: Record<string, string> = {}) => new Request("https://familyfi.test/api/v1/rules", { headers });

describe("jsonWithETag", () => {
  it("answers 200 with the body, a weak tag hashed from it and private no-cache", async () => {
    const response = jsonWithETag(get(), { rules: [] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rules: [] });
    expect(response.headers.get("etag")).toMatch(/^W\/"[A-Za-z0-9_-]{32}"$/);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(response.headers.get("vary")).toBe("Authorization, Cookie, Accept-Language");
    expect(response.headers.get("content-type")).toBe("application/json");
  });

  it("names the body: the same body the same tag, another body another", () => {
    const tag = (body: unknown) => jsonWithETag(get(), body).headers.get("etag");
    expect(tag({ rules: [1] })).toBe(tag({ rules: [1] }));
    expect(tag({ rules: [1] })).not.toBe(tag({ rules: [2] }));
  });

  it("answers an empty 304 with the same headers when If-None-Match names the body", async () => {
    const etag = jsonWithETag(get(), { rules: [] }).headers.get("etag")!;
    const response = jsonWithETag(get({ "if-none-match": etag }), { rules: [] });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
    expect(response.headers.get("etag")).toBe(etag);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
  });

  it("answers 200 when If-None-Match names an older body", () => {
    const old = jsonWithETag(get(), { rules: [] }).headers.get("etag")!;
    expect(jsonWithETag(get({ "if-none-match": old }), { rules: [1] }).status).toBe(200);
  });

  it("gives a catalog the same for every caller a max-age", () => {
    expect(jsonWithETag(get(), {}, { maxAge: 3600 }).headers.get("cache-control")).toBe("private, max-age=3600");
  });
});

describe("etagMatches", () => {
  const tag = 'W/"abc"';
  it("compares weakly, in a list, and matches *", () => {
    expect(etagMatches('W/"abc"', tag)).toBe(true);
    expect(etagMatches('"abc"', tag)).toBe(true);
    expect(etagMatches('W/"x", W/"abc"', tag)).toBe(true);
    expect(etagMatches("*", tag)).toBe(true);
  });
  it("does not match another tag or none", () => {
    expect(etagMatches('W/"abd"', tag)).toBe(false);
    expect(etagMatches(null, tag)).toBe(false);
    expect(etagMatches("", tag)).toBe(false);
  });
});

describe("conditional reads in the contract", () => {
  it("serves every GET the spec says can answer 304 through jsonWithETag", () => {
    const conditional = Object.entries(spec.paths)
      .filter(([, item]) => item.get?.responses?.["304"])
      .map(([route]) => route);
    expect(conditional.length).toBeGreaterThan(10);
    for (const route of conditional) {
      const file = path.join(process.cwd(), "src/app", route.replace(/\{(\w+)\}/g, "[$1]"), "route.ts");
      expect(readFileSync(file, "utf8"), route).toContain("jsonWithETag(");
    }
  });
});
