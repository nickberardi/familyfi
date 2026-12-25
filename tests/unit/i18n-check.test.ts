import type { TOptionsBase } from "i18next";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { accept, literalText, main, problems } from "../../scripts/i18n/check.mjs";
import moved from "../../scripts/i18n/moved.json";
import { FILES } from "../../src/i18n/tables";

const repoRoot = path.resolve(__dirname, "../..");

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A temporary folder with this repository's text, moved files and scripts, to break. */
function copy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "familyfi-i18n-"));
  folders.push(dir);
  for (const name of ["src/i18n", "scripts/i18n", ...moved]) fs.cpSync(path.join(repoRoot, name), path.join(dir, name), { recursive: true });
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
  it("finds nothing wrong in this repository", () => {
    expect(problems(repoRoot)).toEqual([]);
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
    expectOne(root, "de", "waits.off", "out of date", "Switched off", "i18n:accept de waits.off");
    expect(accept(root, "de")).toEqual(["waits.off"]);
    expect(problems(root)).toEqual([]);
  });

  it("accepts only the keys it is given", () => {
    const root = copy();
    edit(root, "en/waits.json", { off: "Switched off", never: "Not ever", later: "Later" });
    expect(accept(root, "de", ["waits.off"])).toEqual(["waits.off"]);
    expect(problems(root)).toEqual([
      expect.stringMatching(/de waits\.later: missing/),
      expect.stringMatching(/de waits\.never: out of date/),
    ]);
    const record = path.join(root, "src/i18n/fingerprints/de.json");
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
    expectOne(root, "de", "waits.later", "no record", "i18n:accept de waits.later");
  });

  it("records what it accepts in order", () => {
    const root = copy();
    edit(root, "en/waits.json", { again: "Again" });
    edit(root, "de/waits.json", { again: "Noch einmal" });
    accept(root, "de");
    const keys = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "src/i18n/fingerprints/de.json"), "utf8")));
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

  it("finds a translation of nothing", () => {
    const root = copy();
    edit(root, "de/waits.json", { spaeter: "Später" });
    expectOne(root, "de", "waits.spaeter", "not in English");
    edit(root, "de/waits.json", { spaeter: undefined, off_one: "Aus" });
    expectOne(root, "de", "waits.off_one", "not in English");
  });

  it("asks a language only for the plural forms of the numbers FamilyFi shows", () => {
    const root = copy();
    const languages = [{ tag: "fr", name: "Français", status: "draft" as const }];
    edit(root, "en/a.json", { days_one: "{{count}} day", days_other: "{{count}} days" });
    edit(root, "fr/a.json", { days_one: "{{count}} jour", days_other: "{{count}} jours" });
    accept(root, "fr", [], languages);
    // French has a form for millions, "many", which may be given but isn't needed.
    expect(problems(root, languages)).toEqual([]);
  });

  it("asks a draft only for the areas it has begun, and a released language for all", () => {
    const root = copy();
    edit(root, "en/a.json", { off: "Off" });
    expect(problems(root)).toEqual([]);
    const released = [{ tag: "de", name: "Deutsch", status: "released" as const }];
    expect(problems(root, released)).toEqual([expect.stringMatching(/de.*a\.off.*missing/)]);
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

  it("finds literal text in a moved file", () => {
    const root = copy();
    const file = path.join(root, "src/lib/lengths.ts");
    const source = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, `${source}export function later() {\n  return "Try again later";\n}\n`);
    expectOne(root, `src/lib/lengths.ts:${source.split("\n").length + 1}`, "literal text", "Try again later");
    fs.rmSync(file);
    expectOne(root, "src/lib/lengths.ts", "moved.json");
  });

  it("reads and records from the command line, with nothing else in its output", () => {
    const root = copy();
    fs.symlinkSync(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"));
    // A real process shows the exit code and that nothing else is printed. Each start is slow in CI, so
    // the rest calls the same code here.
    const start = (...args: string[]) =>
      spawnSync(process.execPath, [path.join(root, "scripts/i18n/check.mjs"), ...args], { encoding: "utf8" });
    const run = (...args: string[]) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const status = main(args, root);
        return { status, stderr: error.mock.calls.map(([line]) => `${line}\n`).join("") };
      } finally {
        error.mockRestore();
      }
    };
    expect(run()).toMatchObject({ status: 0, stderr: "" });
    edit(root, "en/waits.json", { off: "Switched off" });
    const stale = start();
    expect(stale.status).toBe(1);
    expect(stale.stderr.trim().split("\n")).toEqual(problems(root));
    const record = path.join(root, "src/i18n/fingerprints/de.json");
    const before = fs.readFileSync(record, "utf8");
    expect(run("--accept", "fr")).toMatchObject({ status: 2, stderr: expect.stringContaining("fr is not a translated language") });
    for (const tag of ["en", "de-AT"]) expect(() => accept(root, tag)).toThrow(tag);
    expect(fs.readFileSync(record, "utf8")).toBe(before);
    expect(run("waits.off").status).toBe(2);
    edit(root, "de-AT/waits.json", { off: "Weg" });
    const accepted = start("--accept", "de", "waits.off");
    expect(accepted).toMatchObject({ status: 0, stderr: "" });
    expect(accepted.stdout).toMatch(/waits\.off.*de-AT/);
    expect(start()).toMatchObject({ status: 0, stderr: "" });
    fs.writeFileSync(path.join(root, "src/i18n/de/waits.json"), "{");
    const malformed = run();
    expect(malformed.status).toBe(2);
    expect(malformed.stderr.trim().split("\n")).toEqual([expect.stringContaining("de/waits.json")]);
  }, 60_000);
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
    const area = copy();
    edit(area, "de/extra.json", { off: "Aus" });
    expect(listed).not.toEqual(onDisk(area));
    const region = copy();
    edit(region, "de-AT/waits.json", { off: "Weg" });
    expect(listed).not.toEqual(onDisk(region));
  });
});

describe("literal text", () => {
  const found = (source: string) => literalText("a.tsx", source).map(({ line, text }: { line: number; text: string }) => `${line} ${text}`);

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
});
