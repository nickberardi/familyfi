import { describe, expect, it } from "vitest";
import { lookupPublishingEnabled } from "@/server/lookup-address";

/**
 * Only a household's own server publishes to tunnel.getfamilyfi.com. Development and test servers
 * make a new seed household on every fresh database, and each one left a copy at the project's
 * lookup service until this held.
 */
describe("publishing to the lookup service", () => {
  it("is on for a household's own server", () => {
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "prod" })).toBe(true);
    expect(lookupPublishingEnabled({})).toBe(true);
  });

  it("is off in dev and test unless FAMILYFI_LOOKUP_URL names another service", () => {
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "dev" })).toBe(false);
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "test", CI: "true" })).toBe(false);
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "dev", FAMILYFI_LOOKUP_URL: " " })).toBe(false);
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "dev", FAMILYFI_LOOKUP_URL: "http://localhost:8787" })).toBe(true);
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "test", FAMILYFI_LOOKUP_URL: "https://tunnel.getfamilyfi.com/" })).toBe(false);
  });

  it("is never on in the demo", () => {
    expect(lookupPublishingEnabled({ FAMILYFI_MODE: "demo", FAMILYFI_LOOKUP_URL: "http://localhost:8787" })).toBe(false);
  });
});
