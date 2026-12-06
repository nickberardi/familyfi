import { describe, expect, it } from "vitest";
import { isPreReleaseVersion } from "@/lib/pair-device";
import { pairingStoreRelease } from "@/server/store-release";
import { isPreReleaseLine } from "../../scripts/ci/release-line.mjs";
import { parseTag } from "../../scripts/ci/newest-tag.mjs";

describe("pairing store release", () => {
  it("sends a household's own pre-release server to TestFlight, and a full release to the App Store", () => {
    expect(pairingStoreRelease("2.3.1", { FAMILYFI_MODE: "prod" })).toBe("pre-release");
    expect(pairingStoreRelease("2.2.7", { FAMILYFI_MODE: "prod" })).toBe("full");
    expect(pairingStoreRelease("2.3.1", {})).toBe("pre-release");
  });

  it("always sends the hosted demo to the App Store, whatever it runs", () => {
    expect(pairingStoreRelease("2.3.1", { FAMILYFI_MODE: "demo" })).toBe("full");
    expect(pairingStoreRelease("2.2.7", { FAMILYFI_MODE: "demo" })).toBe("full");
  });

  it("reads a version's line the same way the release workflow does", () => {
    for (const version of ["1.3.0", "1.4.2", "2.0.0", "2.1.4", "2.2.7", "2.3.1", "2.4.0", "3.1.0"]) {
      expect(isPreReleaseVersion(version)).toBe(isPreReleaseLine(parseTag(`v${version}`)));
    }
  });
});
