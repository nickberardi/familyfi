import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { difference, readManifest, renderPng } from "../../scripts/brand/render.mjs";

const root = path.resolve(__dirname, "../..");
const brand = path.join(root, "brand");
const { dir, outputs } = readManifest(path.join(brand, "assets.json")) as {
  dir: string;
  outputs: { out: string; layers: { source: string }[] }[];
};

describe("brand assets", () => {
  it.each(outputs.map((o) => [o.out, o] as const))("%s is rendered from its SVG master", (_out, output) => {
    const committed = fs.readFileSync(path.resolve(dir, output.out));
    expect(difference(committed, renderPng(output, dir))).toBeNull();
  });

  it("renders every brand PNG from a master", () => {
    const listed = new Set(outputs.map((o) => path.resolve(dir, o.out)));
    const pub = path.join(root, "public/brand");
    for (const file of fs.readdirSync(pub).filter((f) => f.endsWith(".png"))) {
      expect(listed.has(path.join(pub, file)), `public/brand/${file} is in brand/assets.json`).toBe(true);
    }
  });

  it("draws every shield from one master", () => {
    const shields = outputs.filter((o) => /shield-family|app-icon/.test(o.out));
    expect(shields.length).toBeGreaterThan(0);
    for (const output of shields) expect(output.layers.map((l) => l.source)).toEqual(["shield-family.svg"]);
  });

  it("keeps a light and a dark version of each lockup piece", () => {
    for (const piece of ["check-shield", "wordmark", "tagline", "lockup"]) {
      for (const ground of ["light", "dark"]) {
        expect(fs.existsSync(path.join(brand, `${piece}-${ground}.svg`)), `${piece}-${ground}.svg`).toBe(true);
      }
    }
  });

  it("names no colour outside the brand's in a master", () => {
    const art = new Set(["#000a1e", "#03a0ef", "#ffffff"]);
    // Only the lockup pieces set text, in the product's inks.
    const text = new Set([...art, "#1c1c1e", "#3a3a3c", "#7e849a"]);
    for (const file of fs.readdirSync(brand).filter((f) => f.endsWith(".svg"))) {
      const allowed = /^(wordmark|tagline|lockup)-/.test(file) ? text : art;
      const colours = fs.readFileSync(path.join(brand, file), "utf8").match(/#[0-9a-f]{6}\b/gi) ?? [];
      expect(colours.map((c) => c.toLowerCase()).filter((c) => !allowed.has(c)), file).toEqual([]);
    }
  });
});
