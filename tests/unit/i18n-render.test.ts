import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { androidStrings, render, xcstrings } from "../../scripts/i18n/render.mjs";

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/i18n/render.mjs");
const manifest = path.join(root, "native/i18n.json");

const folders: string[] = [];
function folder(files: Record<string, unknown> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "familyfi-i18n-"));
  folders.push(dir);
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(content));
  }
  return dir;
}
afterEach(() => folders.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const apple = (text: string, languages: string[], key: string) =>
  JSON.parse(xcstrings(["a"], languages, text)).strings[key].localizations;

describe("native string files", () => {
  it("writes each language's plurals and values for Apple and Android", () => {
    const catalog = JSON.parse(xcstrings(["lengths"], ["en", "de"]));
    expect(catalog.sourceLanguage).toBe("en");
    expect(catalog.strings["lengths.hours"].localizations.de.variations.plural.one.stringUnit.value).toBe("%1$lld Stunde");
    expect(catalog.strings["lengths.hoursAndMinutes"].localizations.en.stringUnit.value).toBe("%1$@ %2$@");
    expect(androidStrings(["lengths"], "de")).toContain('<plurals name="familyfi_lengths_hours">');
    expect(androidStrings(["lengths"], "de")).toContain('<item quantity="other">%1$d Stunden</item>');
    expect(androidStrings(["lengths"], "de")).toContain('<string name="familyfi_lengths_hoursAndMinutes">%1$s %2$s</string>');
    // The language the text is in, which is not always the phone's.
    expect(androidStrings(["lengths"], "de")).toContain('<string name="familyfi_language">de</string>');
  });

  it("keeps a percent sign, quotes and an ampersand as written", () => {
    const text = folder({
      "en/a.json": { valued: `Sam's 50% & "more" {{length}}`, plain: "50% of <all>, 20% off", odd: "?  \\ two\n" },
    });
    expect(apple(text, ["en"], "a.valued").en.stringUnit.value).toBe(`Sam's 50%% & "more" %1$@`);
    // Not formatted, so a doubled sign would be shown doubled.
    expect(apple(text, ["en"], "a.plain").en.stringUnit.value).toBe("50% of <all>, 20% off");
    const android = androidStrings(["a"], "en", text);
    expect(android).toContain(String.raw`>Sam\'s 50%% &amp; \"more\" %1$s<`);
    expect(android).toContain('formatted="false">50% of &lt;all>, 20% off<');
    expect(android).toContain(String.raw`>\? \u0020\\ two\n<`);
  });

  it("numbers values as the English does in every language, the count first", () => {
    const text = folder({
      "en/a.json": { left_one: "{{who}} has an hour of {{what}}", left_other: "{{who}} has {{count}} hours of {{what}}" },
      "de/a.json": { left_one: "{{what}}: eine Stunde für {{who}}", left_other: "{{what}}: {{count}} Stunden für {{who}}" },
    });
    const { en, de } = apple(text, ["en", "de"], "a.left");
    expect(en.variations.plural.one.stringUnit.value).toBe("%2$@ has an hour of %3$@");
    expect(de.variations.plural.other.stringUnit.value).toBe("%3$@: %1$lld Stunden für %2$@");
    expect(androidStrings(["a"], "de", text)).toContain('<item quantity="other">%3$s: %1$d Stunden für %2$s</item>');
  });

  it("fails on a value the English does not have, naming the entry", () => {
    const text = folder({ "en/a.json": { off: "Off" }, "de/a.json": { off: "Aus {{wer}}" } });
    expect(() => androidStrings(["a"], "de", text)).toThrow(/de.*a\.off.*wer/);
  });

  it("fills what a region lacks from its language, then English", () => {
    const text = folder({
      "en/a.json": { off: "Off", never: "Never", later: "Later" },
      "de/a.json": { off: "Aus", never: "Nie" },
      "de-AT/a.json": { off: "Weg" },
    });
    const values = ["a.off", "a.never", "a.later"].map((key) => apple(text, ["en", "de-AT"], key)["de-AT"].stringUnit.value);
    expect(values).toEqual(["Weg", "Nie", "Later"]);

    const dir = folder({ "i18n.json": { outputs: [{ out: "res", format: "android", areas: ["a"] }] } });
    const names = (includeDraft: boolean) =>
      render(path.join(dir, "i18n.json"), { includeDraft, text }).map(({ file }: { file: string }) => path.relative(dir, file));
    expect(names(true)).toEqual(["values", "values-de", "values-de-rAT"].map((name) => `res/${name}/familyfi_words.xml`));
    expect(names(false)).toEqual(["res/values/familyfi_words.xml"]);
  });

  it("holds no draft language unless asked", () => {
    const dir = folder({
      "i18n.json": {
        outputs: [
          { out: "Words.xcstrings", format: "xcstrings", areas: ["lengths", "waits"] },
          { out: "res", format: "android", areas: ["lengths", "waits"] },
        ],
      },
    });
    const languages = (includeDraft: boolean) => {
      const [catalog, ...android] = render(path.join(dir, "i18n.json"), { includeDraft });
      const strings: { localizations: object }[] = Object.values(JSON.parse(catalog.content).strings);
      return [new Set(strings.flatMap((entry) => Object.keys(entry.localizations))), android.length];
    };
    expect(languages(false)).toEqual([new Set(["en"]), 1]);
    expect(languages(true)).toEqual([new Set(["en", "de"]), 2]);
  });

  it("matches the committed files", () => {
    for (const { file, content } of render(manifest)) expect(fs.readFileSync(file, "utf8"), file).toBe(content);
    expect(run(manifest, "--check")).toMatchObject({ status: 0, stderr: "" });
  });

  it("checks, writes and clears its files from the command line", () => {
    const out = folder();
    const german = path.join(out, "familyfi-alerts/android/src/main/res/values-de/familyfi_words.xml");
    const missing = run(manifest, "--check", "--out-root", out);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("values/familyfi_words.xml");

    // Only its own lines: Node's warnings would hide a real problem.
    expect(run(manifest, "--include-draft", "--out-root", out)).toMatchObject({ status: 0, stderr: "" });
    expect(fs.readFileSync(german, "utf8")).toContain("Stunden");
    expect(run(manifest, "--include-draft", "--check", "--out-root", out).status).toBe(0);

    // German left from that render would ship in the next build.
    const left = run(manifest, "--check", "--out-root", out);
    expect(left.status).toBe(1);
    expect(left.stderr).toContain("values-de/familyfi_words.xml");
    expect(run(manifest, "--out-root", out).status).toBe(0);
    expect(fs.existsSync(german)).toBe(false);
    expect(run(manifest, "--check", "--out-root", out).status).toBe(0);
  });
});
