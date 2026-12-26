import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { formatTvCode, normalizeTvCode, TV_CODE_ALPHABET, TV_CODE_INVALID, tvCodeLink } from "@/lib/tv-code";
import { openOnTv, sealForTv, tvCheckNumber, tvKeyPair } from "@/lib/tv-pairing";

describe("pairing a TV", () => {
  it("reads a code however a parent typed or scanned it", () => {
    expect(normalizeTvCode("qrc-def")).toBe("QRCDEF");
    expect(normalizeTvCode(" k7m 2xp ")).toBe("K7M2XP");
    expect(normalizeTvCode(tvCodeLink("K7M2XP"))).toBe("K7M2XP");
    expect(normalizeTvCode("https://getfamilyfi.com/tv#k7m-2xp")).toBe("K7M2XP");
    for (const bad of ["K7M2X", "K7M2XPQ", "K0M2XP", "KIM2XP", "", "https://example.com/?code=K7M2XP"]) {
      expect(() => normalizeTvCode(bad), bad).toThrow(ENGLISH.t(TV_CODE_INVALID));
    }
  });

  it("shows a code in two groups of three, from letters nobody misreads", () => {
    expect(formatTvCode("K7M2XP")).toBe("K7M-2XP");
    expect(tvCodeLink("K7M2XP")).toBe("https://getfamilyfi.com/tv#K7M2XP");
    for (const letter of "01OI") expect(TV_CODE_ALPHABET).not.toContain(letter);
  });

  it("seals a pairing code only the TV that made the key can open", () => {
    const tv = tvKeyPair();
    const other = tvKeyPair();
    const sealed = sealForTv(tv.publicKey, "pairing-code-text");
    expect(sealed).not.toContain("pairing");
    expect(openOnTv(tv.secretKey, sealed)).toBe("pairing-code-text");
    expect(() => openOnTv(other.secretKey, sealed)).toThrow();
    // Two seals of the same code never look alike.
    expect(sealForTv(tv.publicKey, "pairing-code-text")).not.toBe(sealed);
  });

  it("refuses a box that was changed on the way, or is not one", () => {
    const tv = tvKeyPair();
    const sealed = sealForTv(tv.publicKey, "pairing-code-text");
    const flipped = sealed.slice(0, -2) + (sealed.at(-2) === "A" ? "B" : "A") + sealed.at(-1);
    expect(() => openOnTv(tv.secretKey, flipped)).toThrow();
    expect(() => openOnTv(tv.secretKey, "AAAA")).toThrow();
    expect(() => sealForTv("short", "x")).toThrow();
  });

  it("works out the same 4-digit check number from a TV's key on every side, padded to 4 digits", () => {
    // Fixed, so a TV and a FamilyFi of different versions always agree.
    expect(tvCheckNumber("A".repeat(43))).toBe("1351");
    expect(tvCheckNumber("_".repeat(42) + "8")).toBe("0352");
    const { publicKey } = tvKeyPair();
    expect(tvCheckNumber(publicKey)).toMatch(/^\d{4}$/);
    expect(tvCheckNumber(publicKey)).toBe(tvCheckNumber(publicKey));
    expect(() => tvCheckNumber("not-a-key")).toThrow("That isn't a TV's key.");
  });
});
