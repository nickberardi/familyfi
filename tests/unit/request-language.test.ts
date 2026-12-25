import { describe, expect, it } from "vitest";

import { localeFor } from "@/server/language";

describe("the language of a web request", () => {
  it("is the browser's, with its region, when FamilyFi offers it", () => {
    expect(localeFor("de-AT,de;q=0.9", { FAMILYFI_MODE: "dev" })).toBe("de-AT");
    expect(localeFor("de", { FAMILYFI_MODE: "test" })).toBe("de");
    expect(localeFor("en-GB,de;q=0.9", { FAMILYFI_MODE: "prod" })).toBe("en-GB");
  });

  it("is never a draft outside development", () => {
    expect(localeFor("de", { FAMILYFI_MODE: "prod" })).toBe("en");
    expect(localeFor("de", { FAMILYFI_MODE: "demo" })).toBe("en");
    expect(localeFor("de", {})).toBe("en");
  });

  it("is English when the browser asks for nothing FamilyFi has", () => {
    expect(localeFor("nl", { FAMILYFI_MODE: "dev" })).toBe("en");
    expect(localeFor(null, { FAMILYFI_MODE: "dev" })).toBe("en");
    expect(localeFor("*", { FAMILYFI_MODE: "dev" })).toBe("en");
    expect(localeFor(";;q=,<b>", { FAMILYFI_MODE: "dev" })).toBe("en");
  });
});
