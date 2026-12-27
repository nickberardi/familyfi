/**
 * `tests/fixtures/display-vectors.json` is the display behaviour the web app and the
 * companion app (nickberardi/familyfi-mobile, and its Apple Watch's Swift port) must show: labels,
 * states, card actions, the pause sheet, and rule windows with the internet state and
 * day timeline built from them. familyfi-mobile replays the same file, and its Watch the vectors it ports,
 * so this test runs every vector against the TypeScript and fails when either drifts.
 * Change display behaviour and the vectors change in the same pull request.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { LANGUAGES } from "@/i18n/languages";
import { wordsFor } from "@/i18n/tables";
import { DEVICE_RUNNERS, EXCLUDED, MODULES, RUNNERS, type VectorFile } from "@/lib/display-vectors";

const file = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/display-vectors.json"), "utf8")) as VectorFile;

describe("display vectors", () => {
  it("is version 1 with unique names per function", () => {
    expect(file.version).toBe(1);
    const keys = file.vectors.map((vector) => `${vector.fn} / ${vector.name}`);
    expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
  });

  it("covers every exported function, or says why not", () => {
    const exported = Object.values(MODULES).flatMap((module) =>
      Object.entries(module)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => name),
    );
    const covered = new Set(file.vectors.map((vector) => vector.fn));
    expect(exported.filter((name) => !covered.has(name) && !(name in EXCLUDED))).toEqual([]);
    expect(Object.keys(EXCLUDED).filter((name) => !exported.includes(name))).toEqual([]);
    expect(Object.keys(RUNNERS).filter((name) => !exported.includes(name))).toEqual([]);
  });

  it.each(file.vectors.map((vector) => [`${vector.fn} / ${vector.name}`, vector] as const))("%s", (_, vector) => {
    const run = RUNNERS[vector.fn];
    expect(run, `no runner for ${vector.fn}`).toBeDefined();
    // A JSON round trip drops undefined fields, as the fixture and any other reader see them.
    const words = vector.language ? wordsFor(vector.language, vector.hour12) : ENGLISH;
    expect(JSON.parse(JSON.stringify(run!(vector.input, words)))).toEqual(vector.expected);
  });

  it.each(LANGUAGES.map(({ tag }) => tag).filter((tag) => tag !== "en"))("has a case in %s for every function that writes text", (language) => {
    const covered = new Set(file.vectors.filter((vector) => vector.language === language).map((vector) => vector.fn));
    expect(Object.entries(RUNNERS).filter(([fn, run]) => run.length === 2 && !covered.has(fn)).map(([fn]) => fn)).toEqual([]);
  });

  it("names a case's language and its clock together", () => {
    expect(file.vectors.filter((vector) => (vector.language === undefined) !== (vector.hour12 === undefined))).toEqual([]);
  });

  // What one device shows. The watches have no device screens, so these are apart from `vectors`,
  // which they replay in full.
  it("names each device vector once, and leaves no device function without one", () => {
    const keys = file.devices!.map((vector) => `${vector.fn} / ${vector.name}`);
    expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
    expect([...new Set(file.devices!.map((vector) => vector.fn))].sort()).toEqual(Object.keys(DEVICE_RUNNERS).sort());
  });

  it.each((file.devices ?? []).map((vector) => [`${vector.fn} / ${vector.name}`, vector] as const))("devices: %s", (_, vector) => {
    const run = DEVICE_RUNNERS[vector.fn];
    expect(run, `no runner for ${vector.fn}`).toBeDefined();
    expect(JSON.parse(JSON.stringify(run!(vector.input, ENGLISH)))).toEqual(vector.expected);
  });
});
