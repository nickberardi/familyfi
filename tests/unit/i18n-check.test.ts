import type { TOptionsBase } from "i18next";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { accept, literalText, main, problems as problemsIn } from "../../scripts/i18n/check.mjs";
import { writeKnownNames } from "../../scripts/i18n/known-names.mjs";
import knownNames from "../../src/i18n/known-names.json";
import { LANGUAGES } from "../../src/i18n/languages";
import { FILES } from "../../src/i18n/tables";
import { ENGLISH } from "../../src/i18n/english";
import { createWords } from "../../src/i18n/words";
import { lengthText } from "../../src/lib/lengths";

const repoRoot = path.resolve(__dirname, "../..");

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** The only code in a copy beside src/i18n: with all of it, each test would get slower with every file added. */
const CODE_FILE = "src/lib/lengths.ts";
const NOT_SHOWN = "scripts/i18n/not-shown.json";
const RECORD = "src/i18n/fingerprints.json";

/** The languages of a copy: with every one, each test would have to break and mend them all. */
const COPIED = LANGUAGES.filter(({ tag }) => ["en", "de"].includes(tag));
const problems = (root: string, languages = root === repoRoot ? LANGUAGES : COPIED) => problemsIn(root, languages);

/** The areas of a copy that the tests here change: with all of them, each check would take several times as long. */
const AREAS = ["lengths", "rules", "setup", "waits"];
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(repoRoot, file), "utf8"));
const inCopy = (key: string) => AREAS.includes(key.split(".")[0]!);
/** The one entry of a copy that only a developer reads. */
const DEVELOPERS = { area: "errors", key: "jsonBody" };

/** A temporary folder with some of this repository's text, its scripts, and one code file, to break. */
function copy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "familyfi-i18n-"));
  folders.push(dir);
  const text = path.join(repoRoot, "src/i18n");
  const isCopied = (file: string) => !file.endsWith(".json") || path.dirname(file) === text || AREAS.includes(path.basename(file, ".json"));
  fs.cpSync(text, path.join(dir, "src/i18n"), { recursive: true, filter: isCopied });
  for (const name of ["scripts/i18n", CODE_FILE]) fs.cpSync(path.join(repoRoot, name), path.join(dir, name), { recursive: true });
  const { area, key } = DEVELOPERS;
  const english = read(`src/i18n/en/${area}.json`)[key];
  fs.writeFileSync(path.join(dir, `src/i18n/en/${area}.json`), JSON.stringify({ [key]: english }));
  fs.writeFileSync(path.join(dir, "scripts/i18n/english-only.json"), JSON.stringify([`${area}.${key}`]));
  const record = read(RECORD);
  record.english = Object.fromEntries(Object.entries(record.english).filter(([entry]) => inCopy(entry)));
  record.behind = Object.fromEntries(Object.entries(record.behind as Record<string, string[]>).map(([tag, keys]) => [tag, keys.filter(inCopy)]));
  fs.writeFileSync(path.join(dir, RECORD), JSON.stringify(record));
  const languages = path.join(dir, "src/i18n/languages.ts");
  const all = fs.readFileSync(languages, "utf8");
  // What the command line reads there.
  fs.writeFileSync(languages, all.replace(/^ *\{ tag: "(?!en"|de")[^\n]*\n/gm, ""));
  fs.writeFileSync(path.join(dir, NOT_SHOWN), JSON.stringify(["src/i18n/languages.ts", "src/i18n/words.ts"]));
  return dir;
}

type Entries = Record<string, string | undefined>;
/** Changes a language file, making it if need be; `undefined` removes an entry. */
function edit(root: string, name: string, changes: Entries) {
  const file = path.join(root, "src/i18n", name);
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...current, ...changes }));
}

function expectOne(root: string, ...parts: string[]) {
  const found = problems(root);
  expect(found).toHaveLength(1);
  for (const part of parts) expect(found[0]).toContain(part);
}

describe("translation checks", () => {
  // Reads and parses every file that may hold text. That is a second's work alone and many on a busy
  // machine, so it is done as the file loads, before any test's own time starts.
  const inRepository = problems(repoRoot);

  it("wants no translation of what only a developer reads, and says when the list names nothing", () => {
    const root = copy();
    const list = path.join(root, "scripts/i18n/english-only.json");
    const keys = JSON.parse(fs.readFileSync(list, "utf8")) as string[];
    expect(keys).toContain("errors.jsonBody");
    fs.writeFileSync(list, JSON.stringify(keys.filter((key) => key !== "errors.jsonBody")));
    expectOne(root, "de errors.jsonBody: missing");
    fs.writeFileSync(list, JSON.stringify([...keys, "errors.nothing"]));
    expectOne(root, "errors.nothing: not in English");
  });

  it("finds nothing wrong in this repository", () => {
    expect(inRepository).toEqual([]);
  });

  it("finds a rule's own name that known-names.json lacks, until it is written again, and keeps the wording before it", () => {
    const root = copy();
    const names = () => JSON.parse(fs.readFileSync(path.join(root, "src/i18n/known-names.json"), "utf8")) as Record<string, string[]>;
    edit(root, "en/rules.json", { presetBedtime: "Lights out" });
    accept(root, "de");
    expectOne(root, "src/i18n/known-names.json", "Lights out", "pnpm run i18n");
    writeKnownNames(root);
    expect(problems(root)).toEqual([]);
    expect(names().bedtime).toEqual([...knownNames.bedtime, "Lights out"]);
    // A region's own wording is a name a rule may be saved under too.
    edit(root, "de-AT/rules.json", { presetBedtime: "Bettzeit" });
    expect(problems(root).join()).toContain("Bettzeit");
    writeKnownNames(root);
    expect(names().bedtime).toEqual([...knownNames.bedtime, "Lights out", "Bettzeit"]);
    expect(names().homeworkTime).toEqual(knownNames.homeworkTime);
  });

  it("finds one name given to two of the rules, which code could not tell apart", () => {
    const root = copy();
    edit(root, "en/setup.json", { ruleDinner: "Bedtime" });
    accept(root, "de");
    writeKnownNames(root);
    expectOne(root, "src/i18n/known-names.json", "Bedtime", "bedtime", "dinner");
  });

  it("finds an entry with no translation, which accepting does not hide", () => {
    const root = copy();
    edit(root, "en/waits.json", { later: "Later" });
    expectOne(root, "de", "waits.later", "missing");
    accept(root, "de");
    expectOne(root, "de", "waits.later", "missing");
    // A blank is not a translation.
    edit(root, "de/waits.json", { later: " " });
    accept(root, "de");
    expectOne(root, "de", "waits.later", "missing");
  });

  it("finds a translation whose English has changed, until it is accepted", () => {
    const root = copy();
    edit(root, "en/waits.json", { off: "Switched off" });
    expectOne(root, "de", "waits.off", "out of date", "Switched off", "check.mjs --accept de waits.off");
    expect(accept(root, "de")).toEqual(["waits.off"]);
    expect(problems(root)).toEqual([]);
  });

  it("keeps the other languages out of date when one accepts the new English", () => {
    const root = copy();
    const both = LANGUAGES.filter(({ tag }) => ["en", "de", "fr"].includes(tag));
    edit(root, "en/waits.json", { off: "Switched off" });
    expect(accept(root, "de", ["waits.off"], both)).toEqual(["waits.off"]);
    expect(problems(root, both)).toEqual([expect.stringMatching(/^fr waits\.off: out of date/)]);
    expect(accept(root, "fr", ["waits.off"], both)).toEqual(["waits.off"]);
    expect(problems(root, both)).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(root, RECORD), "utf8")).behind).toEqual({});
  });

  it("accepts only the keys it is given", () => {
    const root = copy();
    edit(root, "en/waits.json", { off: "Switched off", never: "Not ever", later: "Later" });
    expect(accept(root, "de", ["waits.off"])).toEqual(["waits.off"]);
    expect(problems(root)).toEqual([
      expect.stringMatching(/de waits\.later: missing/),
      expect.stringMatching(/de waits\.never: out of date/),
    ]);
    const record = path.join(root, RECORD);
    const before = fs.readFileSync(record, "utf8");
    // One not in English and one not in German: neither they nor the good key are recorded.
    for (const key of ["waits.spaeter", "waits.later"]) expect(() => accept(root, "de", ["waits.never", key])).toThrow(key);
    expect(fs.readFileSync(record, "utf8")).toBe(before);
  });

  it("counts a change to any plural form of the English", () => {
    const root = copy();
    edit(root, "en/lengths.json", { hours_one: "{{count}} full hour" });
    expectOne(root, "de", "lengths.hours", "out of date");
  });

  it("finds a translation with no record of its English", () => {
    const root = copy();
    edit(root, "en/waits.json", { later: "Later" });
    edit(root, "de/waits.json", { later: "Später" });
    expectOne(root, "de", "waits.later", "no record", "check.mjs --accept de waits.later");
  });

  it("records what it accepts in order", () => {
    const root = copy();
    edit(root, "en/waits.json", { again: "Again" });
    edit(root, "de/waits.json", { again: "Noch einmal" });
    accept(root, "de");
    const keys = Object.keys(JSON.parse(fs.readFileSync(path.join(root, RECORD), "utf8")).english);
    expect(keys).toContain("waits.again");
    expect(keys).toEqual([...keys].sort());
  });

  it("finds a placeholder that is gone or made up", () => {
    const root = copy();
    edit(root, "de/waits.json", { before: "vorher" });
    expectOne(root, "de", "waits.before", "placeholder", "{{length}}");
    edit(root, "de/waits.json", { before: "{{length}} vor {{wem}}" });
    expectOne(root, "de", "waits.before", "placeholder", "{{wem}}");
  });

  it("finds a count gone from any plural form, English's own included", () => {
    const root = copy();
    edit(root, "de/lengths.json", { hours_one: "Stunde" });
    expectOne(root, "de", "lengths.hours_one", "placeholder", "{{count}}");
    const english = copy();
    edit(english, "en/lengths.json", { hours_one: "an hour" });
    accept(english, "de");
    expectOne(english, "en", "lengths.hours_one", "placeholder", "{{count}}");
  });

  it("finds a blank in English, and in a region, where it would replace the language's text", () => {
    const root = copy();
    edit(root, "de-AT/waits.json", { before: "", off: " " });
    expect(problems(root)).toEqual([
      expect.stringMatching(/^de-AT waits\.before: blank; remove it.* de /),
      expect.stringMatching(/^de-AT waits\.off: blank; remove it.* de /),
    ]);
    const english = copy();
    edit(english, "en/waits.json", { off: "" });
    accept(english, "de");
    expectOne(english, "en", "waits.off", "blank");
  });

  // Every name i18next's `t` takes as an option; the type fails when an update adds one.
  const options: Record<Exclude<keyof TOptionsBase, "count">, true> = {
    context: true, defaultValue: true, fallbackLng: true, interpolation: true, joinArrays: true, keyPrefix: true,
    keySeparator: true, lng: true, lngs: true, ns: true, nsSeparator: true, ordinal: true, postProcess: true,
    replace: true, returnDetails: true, returnObjects: true, skipInterpolation: true,
  };
  it.each([...Object.keys(options), "defaultValue_other"])("refuses the placeholder name %s, an option of i18next", (name) => {
    const root = copy();
    edit(root, "en/waits.json", { off: `Off {{${name}}}` });
    edit(root, "de/waits.json", { off: `Aus {{${name}}}` });
    accept(root, "de");
    expectOne(root, "en", "waits.off", "placeholder", `{{${name}}}`, "i18next");
  });

  it("names the regions with their own text for an entry whose English changed", () => {
    const root = copy();
    edit(root, "de-AT/waits.json", { off: "Weg" });
    edit(root, "en/waits.json", { off: "Switched off", never: "Not ever" });
    const [never, off] = problems(root).sort();
    expect(never).toMatch(/waits\.never/);
    expect(never).not.toContain("de-AT");
    expect(off).toMatch(/de waits\.off.*de-AT/);
  });

  it("reads only JSON files, and names one it cannot read", () => {
    const root = copy();
    fs.writeFileSync(path.join(root, "src/i18n/de/.DS_Store"), "\0");
    expect(problems(root)).toEqual([]);
    fs.writeFileSync(path.join(root, "src/i18n/de/waits.json"), "{ off: ");
    expect(() => problems(root)).toThrow(/de\/waits\.json/);
  });

  it("finds a missing plural form, English's own included", () => {
    const root = copy();
    edit(root, "de/lengths.json", { hours_one: undefined });
    expectOne(root, "de", "lengths.hours", "plural form", "one");
    const english = copy();
    edit(english, "en/waits.json", { times_other: "{{count}} times" });
    edit(english, "de/waits.json", { times_one: "{{count}} Mal", times_other: "{{count}} Mal" });
    accept(english, "de");
    expectOne(english, "en", "waits.times", "plural form", "one");
  });

  it("finds a blank entry for a key English lacks", () => {
    const root = copy();
    edit(root, "de/waits.json", { spaeter: "", off_one: " " });
    expect(problems(root)).toEqual([
      expect.stringMatching(/^de waits\.off_one: not in English/),
      expect.stringMatching(/^de waits\.spaeter: not in English/),
    ]);
  });

  it("reads a placeholder's name without its spaces or unescape mark", () => {
    const root = copy();
    edit(root, "en/waits.json", { seen: "{{- count }} seen {{ context }}" });
    edit(root, "de/waits.json", { seen: "{{count}} gesehen {{context}}" });
    accept(root, "de");
    expect(problems(root)).toEqual([expect.stringContaining("placeholder {{context}} is an option")]);
  });

  it("names the key to accept when given one of its plural forms", () => {
    const root = copy();
    expect(() => accept(root, "de", ["lengths.hours_one"])).toThrow(/lengths\.hours_one.*name lengths\.hours$/);
  });

  it.each(["de-AT/waits.json", "fr/waits.json", "fingerprints.json"])("accepts nothing while %s is malformed", (name) => {
    const root = copy();
    edit(root, "en/waits.json", { off: "Switched off" });
    fs.mkdirSync(path.dirname(path.join(root, "src/i18n", name)), { recursive: true });
    fs.writeFileSync(path.join(root, "src/i18n", name), "{");
    const record = path.join(root, RECORD);
    const before = fs.readFileSync(record, "utf8");
    expect(() => accept(root, "de")).toThrow(name);
    expect(fs.readFileSync(record, "utf8")).toBe(before);
  });

  it("finds a translation of nothing", () => {
    const root = copy();
    edit(root, "de/waits.json", { spaeter: "Später" });
    expectOne(root, "de", "waits.spaeter", "not in English");
    edit(root, "de/waits.json", { spaeter: undefined, off_one: "Aus" });
    expectOne(root, "de", "waits.off_one", "not in English");
  });

  it("asks a language for every plural form it has", () => {
    const root = copy();
    const languages = [{ tag: "fr", name: "Français" }];
    edit(root, "en/a.json", { days_one: "{{count}} day", days_other: "{{count}} days" });
    edit(root, "fr/a.json", { days_one: "{{count}} jour", days_other: "{{count}} jours" });
    accept(root, "fr", [], languages);
    // Millions: "1 000 000 de jours".
    expect(problems(root, languages)).toEqual([expect.stringMatching(/^fr a\.days: .*plural form.*many/)]);
    edit(root, "fr/a.json", { days_many: "{{count}} de jours" });
    accept(root, "fr", [], languages);
    expect(problems(root, languages)).toEqual([]);
  });

  it("wants every entry in every language", () => {
    const root = copy();
    edit(root, "en/a.json", { off: "Off" });
    expect(problems(root)).toEqual([expect.stringMatching(/de.*a\.off.*missing/)]);
  });

  it("lets a region hold only what differs, but checks what it holds", () => {
    const root = copy();
    edit(root, "de-AT/waits.json", { off: "Weg" });
    expect(problems(root)).toEqual([]);
    edit(root, "de-AT/waits.json", { before: "vorher" });
    expectOne(root, "de-AT", "waits.before", "placeholder");
    edit(root, "de-AT/waits.json", { before: undefined, spaeter: "Später" });
    expectOne(root, "de-AT", "waits.spaeter", "not in English");
  });

  it("finds literal text in any code file, but not in one listed as not shown, or one written from the text", () => {
    const root = copy();
    const add = (name: string, source: string) => {
      fs.mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), source);
    };
    add("src/ui/Plain.tsx", 'export const plain = "timeout";\n');
    add("src/ui/Marked.tsx", 'export const title = "FamilyFi"; // not shown: the product\'s name\n');
    add("targets/a/FFKnownNames.swift", '// Written by familyfi\'s scripts/i18n/render.mjs from src/i18n/known-names.json.\nlet a = "Try again later"\n');
    add("native/a/android/build/Made.kt", 'val a = "Try again later"\n');
    add("src/server/log.ts", 'export const line = "Try again later";\n');
    expectOne(root, "src/server/log.ts:1", "literal text", "Try again later", "; move it to src/i18n ");
    const listed = JSON.parse(fs.readFileSync(path.join(root, NOT_SHOWN), "utf8"));
    fs.writeFileSync(path.join(root, NOT_SHOWN), JSON.stringify([...listed, "src/server/log.ts"]));
    expect(problems(root)).toEqual([]);
    fs.rmSync(path.join(root, "src/server/log.ts"));
    expectOne(root, "src/server/log.ts", "not found", NOT_SHOWN);
  });

  describe("from the command line", () => {
    /** A real process, which shows the exit code and that nothing else is printed. Starting one is slow in CI, so each test starts one at most and the rest calls the same code here. */
    const start = (root: string, ...args: string[]) =>
      spawnSync(process.execPath, [path.join(root, "scripts/i18n/check.mjs"), ...args], { encoding: "utf8" });
    const run = (root: string, ...args: string[]) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const status = main(args, root);
        return { status, stderr: error.mock.calls.map(([line]) => `${line}\n`).join("") };
      } finally {
        error.mockRestore();
      }
    };

    // The one start that loads TypeScript, so it too is done as the file loads.
    const well = copy();
    fs.symlinkSync(path.join(repoRoot, "node_modules"), path.join(well, "node_modules"));
    const [started, called] = [start(well), run(well)];

    it("prints nothing and passes when all is well", () => {
      expect(started).toMatchObject({ status: 0, stdout: "", stderr: "" });
      expect(called).toMatchObject({ status: 0, stderr: "" });
    });

    it("prints each problem and fails, and leaves the code be when asked for the text alone", () => {
      const root = copy();
      edit(root, "en/waits.json", { off: "Switched off" });
      const stale = problems(root);
      expect(stale).toHaveLength(1);
      fs.appendFileSync(path.join(root, CODE_FILE), 'export const later = "Try again later";\n');
      const textAlone = start(root, "--text");
      expect(textAlone.status).toBe(1);
      expect(textAlone.stderr.trim().split("\n")).toEqual(stale);
      // This run knows every language, the copy's own two.
      const all = run(root);
      expect(all.status).toBe(1);
      expect(all.stderr.split("\n").filter((line) => line.startsWith("de "))).toEqual(stale);
      expect(all.stderr).toContain(CODE_FILE);
    });

    it("records a translation, and names the regions to read too", () => {
      const root = copy();
      edit(root, "en/waits.json", { off: "Switched off" });
      edit(root, "de-AT/waits.json", { off: "Weg" });
      const accepted = start(root, "--accept", "de", "waits.off");
      expect(accepted).toMatchObject({ status: 0, stderr: "" });
      expect(accepted.stdout).toMatch(/waits\.off.*de-AT/);
      expect(problems(root)).toEqual([]);
    });

    it("records nothing for a language it can't take, or a call it doesn't know", () => {
      const root = copy();
      edit(root, "en/waits.json", { off: "Switched off" });
      const record = path.join(root, RECORD);
      const before = fs.readFileSync(record, "utf8");
      expect(run(root, "--text", "--accept", "de").status).toBe(2);
      expect(run(root, "--accept", "nl")).toMatchObject({ status: 2, stderr: expect.stringContaining("nl is not a translated language") });
      for (const tag of ["en", "de-AT"]) expect(() => accept(root, tag)).toThrow(tag);
      expect(run(root, "waits.off").status).toBe(2);
      expect(fs.readFileSync(record, "utf8")).toBe(before);
    });

    it("names a file it cannot read", () => {
      const root = copy();
      fs.writeFileSync(path.join(root, "src/i18n/de/waits.json"), "{");
      const malformed = run(root);
      expect(malformed.status).toBe(2);
      expect(malformed.stderr.trim().split("\n")).toEqual([expect.stringContaining("de/waits.json")]);
    });
  });
});

describe("an app's own files", () => {
  /** A folder with no src/i18n, as an app has, holding `files`. */
  function app(files: Record<string, string>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "familyfi-app-"));
    folders.push(root);
    for (const [name, source] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), source);
    }
    return root;
  }
  function run(...args: string[]) {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      return { status: main(args), lines: error.mock.calls.map(([line]) => String(line)) };
    } finally {
      error.mockRestore();
    }
  }

  it("lists each text in its TypeScript, Swift and Kotlin by file and line", () => {
    const root = app({
      "src/Screen.tsx": "const a = <Text>Save &amp; close</Text>;\n",
      "targets/A.swift": '// Text("In a comment")\nText("Blocked")\n',
      "modules/B.kt": 'val a = "No end time"\n',
    });
    const { status, lines } = run("--root", root);
    expect(status).toBe(1);
    expect(lines).toEqual([
      expect.stringMatching(/^modules\/B\.kt:1: literal text "No end time"/),
      expect.stringMatching(/^src\/Screen\.tsx:1: literal text "Save & close"; move it to familyfi's src\/i18n /),
      expect.stringMatching(/^targets\/A\.swift:2: literal text "Blocked"/),
    ]);
  });

  it("passes when there is none, and leaves out a file linked in from familyfi", () => {
    const root = app({ "src/a.ts": 'export const a = "timeout";\n', "vendor/B.swift": 'let b = "Try again later"\n' });
    fs.symlinkSync("../vendor/B.swift", path.join(root, "src/B.swift"));
    expect(run("--root", root)).toEqual({ status: 0, lines: [] });
    expect(run("--root", root, "--accept", "de").status).toBe(2);
  });
});

describe("words", () => {
  it.each(["", "*"])("are English for the locale %j", (locale) => {
    const words = createWords(locale, { lengths: { hours_one: "{{count}} hour", hours_other: "{{count}} hours" } });
    expect([words.t("lengths.hours", { count: 1 }), words.t("lengths.hours", { count: 2 })]).toEqual(["1 hour", "2 hours"]);
  });

  it("write no time at all as they did before", () => {
    expect(lengthText(0, ENGLISH)).toBe("0 more minutes");
  });
});

describe("the list of files the app loads", () => {
  /** The areas each folder of text holds, as `tables.ts` should list them. */
  const onDisk = (root: string) =>
    Object.fromEntries(
      fs
        .readdirSync(path.join(root, "src/i18n"), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== "fingerprints")
        .map(({ name }) => {
          const files = fs.readdirSync(path.join(root, "src/i18n", name)).filter((file) => file.endsWith(".json"));
          return [name, files.map((file) => path.basename(file, ".json")).sort()];
        }),
    );
  const listed = Object.fromEntries(Object.entries(FILES).map(([tag, areas]) => [tag, Object.keys(areas).sort()]));

  it("has every file in src/i18n, so none is translated but never shown", () => {
    expect(listed).toEqual(onDisk(repoRoot));
  });

  it("differs for a new area or region it does not list", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "familyfi-i18n-"));
    folders.push(root);
    fs.cpSync(path.join(repoRoot, "src/i18n"), path.join(root, "src/i18n"), { recursive: true });
    expect(listed).toEqual(onDisk(root));
    edit(root, "de/extra.json", { off: "Aus" });
    expect(listed).not.toEqual(onDisk(root));
    fs.rmSync(path.join(root, "src/i18n/de/extra.json"));
    edit(root, "de-AT/waits.json", { off: "Weg" });
    expect(listed).not.toEqual(onDisk(root));
  });
});

describe("literal text", () => {
  const found = (source: string, file = "a.tsx") =>
    literalText(file, source).map(({ line, text }: { line: number; text: string }) => `${line} ${text}`);
  const swift = (source: string) => found(source, "a.swift");
  const kotlin = (source: string) => found(source, "a.kt");

  it("is a string, template or JSX text with a letter and a space or a leading capital", () => {
    expect(found('const a = "Off";')).toEqual(["1 Off"]);
    expect(found("const a = `${n} minutes`;")).toEqual(["1 {…} minutes"]);
    expect(found("const a = `for ${b ? `Sam` : c}`;")).toEqual(["1 for {…}", "1 Sam"]);
    expect(found("const a = (\n  <b>\n    Try later\n  </b>\n);")).toEqual(["3 Try later"]);
    expect(found('const a = <b title="Try later">{n} hours</b>;')).toEqual(["1 Try later", "1 hours"]);
    expect(found('t("waits.for", { length: "An hour" });')).toEqual(["1 An hour"]);
  });

  it("is not punctuation, a key, a type, an import, a directive or a class name", () => {
    const source = `"use client";
import { a } from "Some Package";
export { b } from "Some Package";
type Kind = "Not text" | "Off";
const c: "Not text" = d as "Not text";
const e = { "Some key": "timeout", f: " · ", g: "—" }["Some key"];
const h = \`\${i} \${j}\`;
words.t("Some key");
t(\`Some \${key}\`);
const k = <b className={cn("flex gap-2", l && "mt-2 p-2")} data-testid="Row one"> · {m} </b>;
`;
    expect(found(source)).toEqual([]);
  });

  it("is a word or ending chosen into a template, though it is one lowercase word", () => {
    expect(found('const a = `${n} ${n === 1 ? "device" : "devices"}`;')).toEqual(["1 device", "1 devices"]);
    expect(found('const a = `${n} device${n === 1 ? "" : "s"}`;')).toEqual(["1 {…} device{…}", "1 s"]);
    expect(swift('Text("\\(n) \\(n == 1 ? "device" : "devices")")')).toEqual(["1 device", "1 devices"]);
    expect(kotlin('val a = "$n ${if (n == 1) "device" else "devices"}"')).toEqual(["1 device", "1 devices"]);
    // Not in a path or a class list.
    expect(found('const a = `/rules/${id}/${b ? "disallow" : "resume"}`;\nconst c = `mt-1 ${d ? "hidden" : "block"}`;')).toEqual([]);
    expect(swift('let a = "/rules/\\(b ? "disallow" : "resume")"')).toEqual([]);
  });

  it("is a word chosen straight into JSX, but not into a prop", () => {
    expect(found('const a = <Text>{n} {n === 1 ? "device" : "devices"}</Text>;')).toEqual(["1 device", "1 devices"]);
    expect(found('const a = <>{name ?? ("them")}{b && "s"}</>;')).toEqual(["1 them", "1 s"]);
    expect(found('const a = <Tag tone={b ? "good" : "bad"}>{c === "off" ? d : e}{f(g ? "on" : "off")}</Tag>;')).toEqual([]);
  });

  it("is a button labelled with a header's name", () => {
    expect(found('const a = <Button title="Accept" />;\nconst b = <Button title="Authorization" />;')).toEqual(["1 Accept", "2 Authorization"]);
    expect(swift('Button("Accept")')).toEqual(["1 Accept"]);
  });

  it("is a phrase with a range or hyphenated words in it, not a class list", () => {
    expect(found('const a = `${name} takes 1-2 minutes`;\nconst b = "try again in 5-10 minutes";')).toEqual(["1 {…} takes 1-2 minutes", "2 try again in 5-10 minutes"]);
    expect(found('const a = `${n} built-in ad-blocking`;\nconst b = "5-10 minutes";')).toEqual(["1 {…} built-in ad-blocking", "2 5-10 minutes"]);
    expect(found('const a = "flex gap-2";\nconst b = "sm:flex lg:hidden";')).toEqual([]);
  });

  it("is what Swift passes to an error case, though Kotlin's error() stops on a mistake", () => {
    expect(swift('state = .error("Not reachable")\nreturn Result.error("Not reachable")')).toEqual(["1 Not reachable", "2 Not reachable"]);
    expect(kotlin('val a = State.error("Not reachable")\nval b = c ?: error("No runner")')).toEqual(["1 Not reachable"]);
    expect(swift('error("Not reachable")')).toEqual(["1 Not reachable"]);
  });

  it("is a word put into a template when another value is missing", () => {
    expect(found('const a = `${name ?? "it"} ${n !== 1 && "s"}`;\nconst b = `${c || ("them")}`;')).toEqual(["1 it", "1 s", "2 them"]);
    expect(found('const a = `/rules/${kind ?? "all"}`;\nconst b = `${c === "d" && e}`;')).toEqual([]);
    // Nor an identifier, joined without a space.
    expect(found('const id = `${testID}-${chip ?? "all"}`;')).toEqual([]);
  });

  it("is in a function, JSX or a name that only starts like a style", () => {
    expect(found('const fontSizeTitle = "Text size";')).toEqual(["1 Text size"]);
    expect(found('const RuleStyle = () => <Text>Every day</Text>;\nconst a = { dayStyle: function () { return "Every day"; } };')).toEqual(["1 Every day", "2 Every day"]);
    expect(found('const emptyStyle = <Text>No days</Text>;\nconst b = <List labelStyle={() => "No days"} />;')).toEqual(["1 No days", "2 No days"]);
    expect(found('const a = { fontFamily: "Menlo", fontVariantNumeric: "Tabular nums", monoFont: "Menlo" };')).toEqual([]);
  });

  it("is still found after a Swift regular expression that holds a quote", () => {
    expect(swift('let a = /["]/\nText("Off")\nText("Try later")')).toEqual(["2 Off", "3 Try later"]);
  });

  it("decodes JSX's entities before looking for letters", () => {
    expect(found("const a = <Text>Save &amp; close</Text>;")).toEqual(["1 Save & close"]);
    expect(found('const a = <b title="Parents&rsquo; devices" />;')).toEqual(["1 Parents’ devices"]);
    expect(found('const a = [<Text>&middot;</Text>, <Text> &#8212; </Text>, <Text>&nbsp;&hellip;</Text>, "—", "…"];')).toEqual([]);
  });

  it("is not what a developer reads, though a refusal the app shows is", () => {
    expect(found('throw new Error("No runner");\nconsole.warn("Could not sync");\nthrow new TypeError(`Bad ${a} given`);')).toEqual([]);
    expect(found('throw new ApiError(400, "x", "Pick a day.");')).toEqual(["1 Pick a day."]);
    // A plain Error's whole sentence is shown where it is caught.
    expect(found('if (!a) throw new Error("Set them as Adult first.");')).toEqual(["1 Set them as Adult first."]);
  });

  it("is not a colour, a style, a font or a class list", () => {
    const source = `const a = "rgba(0, 0, 0, 0.1)";
const b = "1px solid var(--ff-line)";
const c = <b className="flex gap-2" style={{ fontFamily: "ui-monospace, Menlo" }} rel="noopener noreferrer" />;
const d = { fontFamily: "ui-monospace, Menlo", boxShadow: "0 0 0 3px", labelStyle: { font: "Menlo" } };
const e = <Text style={[a, { fontFamily: "Menlo" }]} />;
const MONO = Platform.select({ ios: "Menlo", default: "monospace" });
const f = "inline-flex items-center gap-1 text-[var(--ff-accent)]";
const g = \`0 0 0 3px \${ring}\`;
const h = <path d="M12 2 L4 6 Z" />;
const i = \`M\${x} \${y}h1v1h-1z\`;
const j = "(min-width: 768px)";
const k = "a[href], button:not([disabled])";
`;
    expect(found(source)).toEqual([]);
    // Words with a hyphen are still words.
    expect(found('const a = "sign-in expired";\nconst b = <b aria-label="Sign-in" />;')).toEqual(["1 sign-in expired", "2 Sign-in"]);
  });

  it("is not an identifier a program reads: a method, a zone, a header, a key or a code", () => {
    const source = `fetch(a, { method: "POST", headers: { Authorization: \`Bearer \${token}\`, "X-A": "Content-Type" } });
const zone = b ?? "America/New_York";
const c = { timeZone: "UTC", code: "AF" };
if (event.key === "Escape" || error.name !== "AbortError") d.name = "TrustError";
const e = f.normalize("NFD") + "FAMILYFI_REMOTE_ACCESS_PORT";
`;
    expect(found(source)).toEqual([]);
    expect(found('const a = b.label === "Unblock";')).toEqual(["1 Unblock"]);
  });

  it("is not a line marked as not shown, with its reason", () => {
    expect(found('const a = "Family"; // not shown: the gateway\'s own name')).toEqual([]);
    expect(found('const a = (\n  <b>\n    Family {/* not shown: brand */}\n  </b>\n);')).toEqual([]);
    expect(swift('let a = "Family" // not shown: brand')).toEqual([]);
    expect(found('const a = "Family"; // not shown:\nconst b = "Off"; // not shown\nconst c = <b>Off {/* not shown: */}</b>;')).toEqual([
      "1 Family",
      "2 Off",
      "3 Off",
    ]);
    // Only its own line.
    expect(found('// not shown: brand\nconst a = "Family";')).toEqual(["2 Family"]);
  });

  it("is in Swift and Kotlin strings, not their comments", () => {
    expect(swift('Text("Blocked")')).toEqual(["1 Blocked"]);
    expect(kotlin('val a = "No end time"')).toEqual(["1 No end time"]);
    const comments = '// "One"\n/* "Two"\n /* "Three" */ "Four" */\nlet a = 1 /// "Five"\n';
    expect(swift(comments)).toEqual([]);
    expect(swift(`${comments}Text("Six") // "Seven"`)).toEqual(["5 Six"]);
    expect(swift('let a = "https://example.com"; let b = "Say \\"Yes\\" now"')).toEqual(['1 Say "Yes" now']);
    expect(swift('let a = """\n  Try again\n  later\n  """\nText("Off")')).toEqual(["1 Try again later", "5 Off"]);
    expect(swift('Text("\\(name ?? "Someone") is here")')).toEqual(["1 {…} is here", "1 Someone"]);
    expect(swift('Text("\\(a) · \\(b)")\nlet c = #"Not "now""#')).toEqual(['2 Not "now"']);
    expect(kotlin('val a = \'"\'; val b = "Hi ${who ?: "Sam"} and $other"')).toEqual(["1 Hi {…} and {…}", "1 Sam"]);
    expect(kotlin('val a = String.format("%02d:%02d", h, m) + "%s %d"')).toEqual([]);
  });

  it("is not a key, a name or a log line in Swift and Kotlin", () => {
    const source = `let a = FFWords.text("watch.blocked")
let b = UserDefaults.standard.string(forKey: "lastGroup")
let c = Logger(subsystem: "Family Fi", category: "Watch sync")
logger.error("Could not sync \\(id)")
print("Got here")
fatalError("No runner")
Image("KidReading"); Image(systemName: "Pause fill")
request.setValue("Bearer \\(token)", forHTTPHeaderField: "Content-Type")
formatter.dateFormat = "h:mm a"
Name("FamilyfiWatch")
view.accessibilityIdentifier("watchGroup-\\(id)")
bundle.localizedString(forKey: key, value: nil, table: "FamilyFiWords")
request.addValue(id, forHTTPHeaderField: header ?? "CF-Access-Client-Id")
let e = "(\\\\d) (AM|PM)\\\\b"
`;
    expect(swift(source)).toEqual([]);
    expect(kotlin('Log.w("Watch", "No phone found")\nerror("No runner")\n@Suppress("DEPRECATION")\nval a = Modifier.testTag("Watch row")')).toEqual([]);
    expect(swift('ContentUnavailableView("Signed out", systemImage: "lock")')).toEqual(["1 Signed out"]);
    // Swift takes what is said to Siri only as a literal.
    expect(swift('phrases: [\n  "Block \\(\\.$group) in \\(.applicationName)",\n]\nSummary("Block \\(\\.$group)")')).toEqual([]);
    // What stops on a mistake is a developer's too, unless it is a whole sentence, as with Error.
    expect(kotlin('val a = b ?: error("No such group.")')).toEqual(["1 No such group."]);
  });
});
