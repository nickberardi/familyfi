import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CHECK_SHIELD, NATIVE_LINE, SHIELD_RATIO, WEB_LINE, WORDMARK_PAD, checkShieldAbove } from "../../src/lib/logo";

// Inter 700 (@fontsource/inter 5.3.1), in em: its ascender and descender, the top of the dot on the
// "i", the dotless ı's advance, and how far the y's tail falls below the baseline.
const INTER = { ascender: 0.96875, descender: 0.2412, iDotTop: 0.7676, dotlessIAdvance: 0.271, yTail: 0.208 };
const TRACKING = -0.01;

describe("the check shield", () => {
  it("is never higher than the dot of Family's i, and level with it", () => {
    const outlineTop = CHECK_SHIELD.foot + CHECK_SHIELD.height - CHECK_SHIELD.inkTop;
    expect(outlineTop).toBeLessThanOrEqual(INTER.iDotTop);
    expect(outlineTop).toBeCloseTo(INTER.iDotTop, 2);
  });

  it("is placed from the baseline the web's line box really has", () => {
    // `leading-none`: Inter's content area, taller than 1em, centred in the 1em line box.
    const halfLeading = (WEB_LINE.height - (INTER.ascender + INTER.descender)) / 2;
    expect(WEB_LINE.baseline).toBeCloseTo(INTER.descender + halfLeading, 3);
  });
});

describe("the wordmark keeps room for what stands outside its line box", () => {
  it("covers the check shield above each line box", () => {
    for (const line of [WEB_LINE, NATIVE_LINE]) {
      expect(WORDMARK_PAD.top).toBeGreaterThanOrEqual(Math.max(0, checkShieldAbove(line)));
    }
  });

  it("covers the check shield past the ı on each side", () => {
    const past = (CHECK_SHIELD.width - (INTER.dotlessIAdvance + TRACKING)) / 2;
    expect(past).toBeGreaterThan(0);
    expect(WORDMARK_PAD.side).toBeGreaterThanOrEqual(past);
  });

  it("covers the y's tail below the web's line box", () => {
    const below = INTER.yTail - WEB_LINE.baseline;
    expect(below).toBeGreaterThan(0);
    expect(WORDMARK_PAD.bottom).toBeGreaterThanOrEqual(below);
  });

  it("is the room the outlined wordmark keeps", () => {
    const lockup = fs.readFileSync(path.resolve(__dirname, "../../brand/lockup.py"), "utf8");
    const pad = lockup.match(/^PAD = \{"top": ([\d.]+), "side": ([\d.]+), "bottom": ([\d.]+)\}/m);
    expect(pad?.slice(1).map(Number)).toEqual([WORDMARK_PAD.top, WORDMARK_PAD.side, WORDMARK_PAD.bottom]);
    expect(lockup).toContain(`CHECK = {"height": ${CHECK_SHIELD.height}, "foot": ${CHECK_SHIELD.foot}}`);
  });
});

describe("the shield's ratio", () => {
  it("matches the PNG the native app draws", () => {
    const png = fs.readFileSync(path.resolve(__dirname, "../../public/brand/shield-family.png"));
    // A PNG's IHDR chunk holds its width and height at bytes 16 and 20.
    expect(SHIELD_RATIO).toBeCloseTo(png.readUInt32BE(16) / png.readUInt32BE(20), 6);
  });
});
