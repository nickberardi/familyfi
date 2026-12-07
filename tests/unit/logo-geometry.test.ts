import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CHECK_SHIELD, NATIVE_LINE, NATIVE_WORDMARK_PAD, SHIELD_RATIO, WORDMARK_PAD, checkShieldAbove } from "../../src/lib/logo";

// Inter 700 (@fontsource/inter 5.3.1), in em: its ascender and descender, the dotless ı's advance,
// and how far the y's tail falls below the baseline.
const INTER = { ascender: 0.96875, descender: 0.2412, dotlessIAdvance: 0.271, yTail: 0.208 };
const TRACKING = -0.01;

// The web sets the wordmark `leading-none`: a 1em line box, Inter's taller content area centred in it.
const halfLeading = (1 - (INTER.ascender + INTER.descender)) / 2;
const WEB_LINE = { height: 1, baseline: INTER.descender + halfLeading };

describe("the wordmark keeps room for what stands outside its line box", () => {
  it("covers the check shield above the web's line box", () => {
    expect(checkShieldAbove(WEB_LINE)).toBeGreaterThan(0);
    expect(WORDMARK_PAD.top).toBeGreaterThanOrEqual(checkShieldAbove(WEB_LINE));
  });

  it("covers the check shield past the ı on each side", () => {
    const past = (CHECK_SHIELD.width - (INTER.dotlessIAdvance + TRACKING)) / 2;
    expect(past).toBeGreaterThan(0);
    expect(WORDMARK_PAD.side).toBeGreaterThanOrEqual(past);
    expect(NATIVE_WORDMARK_PAD.side).toBeGreaterThanOrEqual(past);
  });

  it("covers the y's tail below the web's line box", () => {
    const below = INTER.yTail - WEB_LINE.baseline;
    expect(below).toBeGreaterThan(0);
    expect(WORDMARK_PAD.bottom).toBeGreaterThanOrEqual(below);
  });

  it("covers the check shield above the native app's taller line box", () => {
    expect(checkShieldAbove(NATIVE_LINE)).toBeGreaterThan(WORDMARK_PAD.top);
    expect(NATIVE_WORDMARK_PAD.top).toBeGreaterThanOrEqual(checkShieldAbove(NATIVE_LINE));
    expect(NATIVE_WORDMARK_PAD.bottom).toBeGreaterThanOrEqual(WORDMARK_PAD.bottom);
  });
});

describe("the shield's ratio", () => {
  it("matches the PNG the native app draws", () => {
    const png = fs.readFileSync(path.resolve(__dirname, "../../public/brand/shield-family.png"));
    // A PNG's IHDR chunk holds its width and height at bytes 16 and 20.
    expect(SHIELD_RATIO).toBeCloseTo(png.readUInt32BE(16) / png.readUInt32BE(20), 6);
  });
});
