import { describe, expect, it } from "vitest";
import { API_VERSION } from "@/lib/api-compat";
import { NO_APPS_YET, countsText, picked, profileSummary, supportsScreenTimeProfiles } from "@/lib/screen-time-profiles";

describe("Screen Time profiles", () => {
  it("says how much a pick holds, leaving out what it has none of", () => {
    expect(countsText({ apps: 6, categories: 2, websites: 1 })).toBe("6 apps, 2 categories and 1 website");
    expect(countsText({ apps: 1, categories: 1, websites: 0 })).toBe("1 app and 1 category");
    expect(countsText({ apps: 0, categories: 0, websites: 3 })).toBe("3 websites");
    expect(countsText({ apps: 0, categories: 0, websites: 0 })).toBe("");
  });

  it("summarises a profile by what it does, or says it has no apps yet", () => {
    expect(profileSummary({ mode: "block", counts: { apps: 6, categories: 2, websites: 0 } })).toBe("Blocks 6 apps and 2 categories");
    expect(profileSummary({ mode: "allowOnly", counts: { apps: 4, categories: 0, websites: 0 } })).toBe("Allows only 4 apps");
    expect(profileSummary({ mode: "block", counts: { apps: 0, categories: 0, websites: 0 } })).toBe(NO_APPS_YET);
    expect(picked({ apps: 0, categories: 0, websites: 1 })).toBe(true);
  });

  it("is there from this contract on, and not on a server that does not say its version", () => {
    expect(supportsScreenTimeProfiles(API_VERSION)).toBe(true);
    expect(supportsScreenTimeProfiles("2.2.7")).toBe(false);
    expect(supportsScreenTimeProfiles(undefined)).toBe(false);
  });
});
