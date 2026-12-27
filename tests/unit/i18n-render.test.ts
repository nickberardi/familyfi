import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { LANGUAGES } from "@/i18n/languages";
import type { Table } from "@/i18n/words";
import { FILES } from "@/i18n/tables";
import KNOWN_NAMES from "@/i18n/known-names.json";
import { windowSign } from "@/lib/ask-alert";

import { androidStrings, appShortcuts, knownNameSigns, render, summaries, xcstrings } from "../../scripts/i18n/render.mjs";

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

/** The Swift and Kotlin under `native`, by path there. */
const nativeSource = Object.fromEntries(
  (fs.readdirSync(path.join(root, "native"), { recursive: true }) as string[])
    .filter((name) => /\.(swift|kt)$/.test(name))
    .map((name) => [name, fs.readFileSync(path.join(root, "native", name), "utf8")]),
);
/** Each area's entries, `{ "lengths.hours": ["count"] }`: the values each takes, the count first. */
const entries = new Map(
  Object.entries(FILES.en as Table).flatMap(([area, table]) =>
    Object.entries(table).map(([key, value]): [string, string[]] => {
      const names = [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!);
      const counted = /_(one|other)$/.test(key);
      return [`${area}.${key.replace(/_(one|other)$/, "")}`, [...new Set(counted || names.includes("count") ? ["count", ...names] : names)]];
    }),
  ),
);
/** The entry keys a file names, in calls to the reader or in a table one is picked from. */
const keysIn = (source: string) =>
  [...source.matchAll(/"([a-z]+\.[A-Za-z]+)"/g)].map((match) => match[1]!).filter((key) => key.split(".")[0]! in FILES.en! && entries.has(key));
/** Each call to `FFWords.text` with a key of its own, as the key and how many values follow it. */
function calls(source: string): { key: string; values: number }[] {
  return [...source.matchAll(/FFWords\.text\((?:\w+, )?"([^"]+)"/g)].map((match) => {
    let depth = 1;
    let values = 0;
    for (let at = match.index + match[0].length; depth && at < source.length; at++) {
      if (/[([{]/.test(source[at]!)) depth++;
      else if (/[)\]}]/.test(source[at]!)) depth--;
      else if (source[at] === "," && depth === 1) values++;
    }
    return { key: match[1]!, values };
  });
}

describe("text read by familyfi's own Swift and Kotlin", () => {
  it("names only entries there are, with as many values as they take", () => {
    const read = Object.entries(nativeSource).flatMap(([file, source]) => calls(source).map((call) => ({ file, ...call })));
    expect(read.length).toBeGreaterThan(50);
    expect(read.filter(({ key, values }) => entries.get(key)?.length !== values)).toEqual([]);
    // A key kept in a table is read with no values.
    const messaging = keysIn(nativeSource["familyfi-alerts/android/src/main/java/expo/modules/familyfialerts/AlertMessagingService.kt"]!);
    expect(messaging).toHaveLength(14);
    expect(["alerts.actionAssign", ...messaging].filter((key) => entries.get(key)?.length !== 0)).toEqual([]);
  });

  it("has each module's areas in native/i18n.json", () => {
    const { outputs } = JSON.parse(fs.readFileSync(manifest, "utf8")) as { outputs: { out: string; areas: string[] }[] };
    for (const { out, areas } of outputs) {
      const name = out.slice(0, out.indexOf("/src/"));
      const read = Object.entries(nativeSource).filter(([file]) => file.startsWith(`${name}/`)).flatMap(([, source]) => keysIn(source));
      expect(new Set(read.map((key) => key.split(".")[0])), name).toEqual(new Set(areas));
    }
    // Every Android module that reads text has its own output; Apple's files are linked into the apps' targets, whose manifests list them.
    const android = Object.entries(nativeSource).filter(([file, source]) => file.endsWith(".kt") && calls(source).length).map(([file]) => file.slice(0, file.indexOf("/src/")));
    expect(new Set(android)).toEqual(new Set(outputs.map(({ out }) => out.slice(0, out.indexOf("/src/")))));
  });

  it("is read on Android by a reader of its own, which the alerts module compiles", () => {
    expect(nativeSource["familyfi-words/android/FFWords.kt"]).toContain("fun text(context: Context, key: String, vararg values: Any): String");
    expect(fs.readFileSync(path.join(root, "native/familyfi-alerts/android/build.gradle"), "utf8")).toContain("../../familyfi-words/android");
    // Read by name, which the release build's shrinker can't see.
    expect(fs.readFileSync(path.join(root, "native/familyfi-alerts/android/src/main/res/raw/familyfi_alerts_keep.xml"), "utf8")).toContain("@string/familyfi_*,@plurals/familyfi_*");
  });
});

describe("native string files", () => {
  it("show a typed name as it is, in both formats, as the app does", () => {
    const areas = Object.keys(FILES.en!).filter((area) => area !== "countries");
    const strings = JSON.parse(xcstrings(areas, ["en"])).strings;
    const android = androidStrings(areas, "en");
    /** What Java's and Foundation's formatters do with `%1$s`, `%1$@`, `%1$d` and `%%`. */
    const printf = (format: string, values: unknown[]) =>
      format.replace(/%(?:(\d)\$(?:s|d|@|lld)|%)/g, (_, index) => (index ? String(values[Number(index) - 1]) : "%"));
    /** Each resource's content as Android reads it, by name: searching the file for every entry took seconds. */
    const resources = new Map(
      [...android.matchAll(/<(?:string|plurals) name="(\w+)"[^>]*>(?:\s*<item quantity="one">[^]*?<\/item>\s*<item quantity="other">)?([^<]*)</g)].map(
        ([, name, content]): [string, string] => [
          name!,
          content!.replaceAll("&lt;", "<").replaceAll("&amp;", "&").replace(/\\(?:u0020|(.))/g, (_, char) => (char === undefined ? " " : char === "n" ? "\n" : char)),
        ],
      ),
    );
    for (const typed of ["{{count}}", "50% & <b>", "'", "%1$s %@", "\\n\"$1"]) {
      for (const [key, names] of entries) {
        if (key.startsWith("countries.")) continue;
        const values = names.map((name) => (name === "count" ? 3 : typed));
        const t = ENGLISH.t as (key: string, values: object) => string;
        const shown = t(key, Object.fromEntries(names.map((name, index) => [name, values[index]])));
        const { en } = strings[key].localizations;
        const catalog = ((en.substitutions?.count ?? en).variations?.plural.other ?? en).stringUnit.value;
        const xml = resources.get(`familyfi_${key.replace(".", "_")}`)!;
        // An entry without values is never formatted.
        expect(names.length ? printf(catalog, values) : catalog, key).toBe(shown);
        expect(names.length ? printf(xml, values) : xml, key).toBe(shown);
      }
    }
  });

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

  it("fills in the strings an Android manifest reads, which can't pass a value", () => {
    const text = folder({
      "en/a.json": { tile: "Sam's tile {{number}}", plain: "Tile" },
      "de/a.json": { tile: "Kachel {{number}}", plain: "Kachel" },
    });
    const manifest = (filled: object) => path.join(folder({ "i18n.json": { outputs: [{ out: "res", format: "android", areas: ["a"], filled }] } }), "i18n.json");
    const file = (language: string) =>
      render(manifest({ tile_2: ["a.tile", 2] }), { includeDraft: true, text }).find((each: { file: string }) => each.file.includes(language))!.content;
    expect(file("values/")).toContain(String.raw`<string name="tile_2">Sam\'s tile 2</string>`);
    expect(file("values-de/")).toContain('<string name="tile_2">Kachel 2</string>');
    for (const filled of [{ tile_2: ["a.tile"] }, { tile_2: ["a.plain", 2] }, { tile_2: ["a.gone", 2] }])
      expect(() => render(manifest(filled), { text })).toThrow(/^tile_2: a\.\w+ does not take/);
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

  it("picks a count's words by the number even when they don't say it, which Xcode refuses as plain variations", () => {
    const text = folder({ "en/a.json": { on_one: "Its {{rules}} rule is on.", on_other: "Its {{rules}} rules are on." } });
    const plural = { one: "Its %2$@ rule is on.", other: "Its %2$@ rules are on." };
    const unit = (value: string) => ({ stringUnit: { state: "translated", value } });
    expect(apple(text, ["en"], "a.on").en).toEqual({
      ...unit("%#@count@"),
      substitutions: { count: { argNum: 1, formatSpecifier: "lld", variations: { plural: { one: unit(plural.one), other: unit(plural.other) } } } },
    });
    expect(androidStrings(["a"], "en", text)).toContain('<item quantity="one">Its %2$s rule is on.</item>');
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
    const others = LANGUAGES.map(({ tag }) => `values-${tag}`).filter((folder) => !["values-en", "values-de"].includes(folder));
    expect(names(true)).toEqual(["values", "values-de", "values-de-rAT", ...others].map((name) => `res/${name}/familyfi_words.xml`));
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
    // Every language, and any region a speaker has corrected.
    expect(Object.keys(FILES)).toEqual(expect.arrayContaining(LANGUAGES.map(({ tag }) => tag)));
    expect(languages(true)).toEqual([new Set(Object.keys(FILES)), Object.keys(FILES).length]);
  });

  it("holds every entry in German, in both formats", () => {
    const englishOnly = JSON.parse(fs.readFileSync("scripts/i18n/english-only.json", "utf8")) as string[];
    const areas = Object.keys(FILES.en!);
    const strings: Record<string, { localizations: Record<string, unknown> }> = JSON.parse(xcstrings(areas, ["en", "de"])).strings;
    expect(Object.keys(strings).sort()).toEqual([...entries.keys()].sort());
    expect(Object.entries(strings).filter(([, { localizations }]) => !localizations.de).map(([key]) => key)).toEqual([]);
    // What German lacks would be written in English, so its own files are compared too.
    expect(Object.fromEntries(areas.map((area) => [area, Object.keys(FILES.de![area] ?? {})]))).toEqual(
      Object.fromEntries(areas.map((area) => [area, Object.keys(FILES.en![area]!).filter((key) => !englishOnly.includes(`${area}.${key.replace(/_(one|other)$/, "")}`))])),
    );
  });

  it("gives a rule the same sign whatever language it was saved in", () => {
    const dir = folder({
      "i18n.json": { outputs: [{ out: "FFKnownNames.swift", format: "known-names" }, { out: "FFKnownNames.kt", format: "known-names" }] },
    });
    const files = render(path.join(dir, "i18n.json")).map(({ content }: { content: string }) => content);
    /** Each `"moon" for these names` of the written code, as name to sign. */
    const signs = files.map((source: string) =>
      Object.fromEntries(
        [...source.matchAll(/^ +(?:case )?("[^\n]*?")(?:: return| ->) "(\w+)"$/gm)].flatMap(([, names, sign]) =>
          (JSON.parse(`[${names}]`) as string[]).map((name) => [name, sign]),
        ),
      ),
    );
    const expected = Object.fromEntries(Object.values(KNOWN_NAMES).flat().map((name) => [name, windowSign(name)]).filter(([, sign]) => sign));
    expect(expected).toMatchObject({ Bedtime: "moon", Schlafenszeit: "moon", "Homework time": "book" });
    expect(signs).toEqual([expected, expected]);
    expect(files[0]).toContain("static func sign(_ name: String) -> String?");
    expect(files[1]).toContain("fun sign(name: String): String?");
  });

  it("writes a dollar sign in a rule's name for Kotlin as a letter, not a value", () => {
    const text = folder({ "known-names.json": { bedtime: ["Bed $time"], homeworkTime: [] } });
    expect(knownNameSigns("kotlin", text)).toContain(String.raw`"Bed \$time" -> "moon"`);
    expect(knownNameSigns("swift", text)).toContain('case "Bed $time": return "moon"');
  });

  it("writes Siri's phrases as people would ask, each with the app's name", () => {
    const strings: Record<string, { localizations: Record<string, { stringSet: { values: string[] } }> }> = JSON.parse(appShortcuts(["en", "de"])).strings;
    expect(Object.keys(strings)).toHaveLength(7);
    for (const [key, { localizations }] of Object.entries(strings)) {
      const english = localizations.en!.stringSet.values;
      // Xcode finds an action's phrases by the first one in Swift.
      expect(english[0]).toBe(key);
      for (const { stringSet } of Object.values(localizations)) {
        expect(stringSet.values.length, key).toBeGreaterThan(2);
        for (const phrase of stringSet.values) {
          expect(phrase.split("${applicationName}"), phrase).toHaveLength(2);
          // Apple allows one value besides the app's name, and one phrase asks for it instead.
          expect((phrase.match(/\$\{(group|rule)\}/g) ?? []).length, phrase).toBeLessThan(2);
          expect(phrase).not.toContain("{{");
        }
        expect(stringSet.values.filter((phrase) => !/\$\{(group|rule)\}/.test(phrase)), key).toHaveLength(1);
      }
    }
    // A phrase belongs to one action.
    for (const language of ["en", "de"]) {
      const all = Object.values(strings).flatMap(({ localizations }) => localizations[language]!.stringSet.values.map((phrase) => phrase.replace("${rule}", "${group}")));
      expect(new Set(all).size, language).toBe(all.length);
    }
    expect(Object.keys(JSON.parse(appShortcuts(["en"])).strings["Unblock ${group} in ${applicationName}"].localizations)).toEqual(["en"]);
  });

  it("offers the German phrases FamilyFi's own pages tell people to say", () => {
    const phrases = Object.values(JSON.parse(appShortcuts(["de"])).strings as Record<string, { localizations: { de: { stringSet: { values: string[] } } } }>)
      .flatMap(({ localizations }) => localizations.de.stringSet.values)
      .map((phrase) => phrase.replace(/\$\{(group|rule)\}/, "Sam").replace("${applicationName}", "FamilyFi"));
    const quoted = Object.entries(FILES.de!.rules!).filter(([key]) => /^siri(Block|Pause|Unblock|Resume|MoreTime|IsBlocked)$/.test(key)).map(([, text]) => text);
    const told = quoted.map((text) => text.replace(/\{\{\w+\}\}/, "Sam").replace(/[„“?]/g, ""));
    expect(told).toHaveLength(6);
    expect(told.filter((phrase) => !phrases.includes(phrase))).toEqual([]);
  });

  it("writes the shortcuts' sentences under their English, as Swift names them", () => {
    const { strings } = JSON.parse(summaries(["en", "de"]));
    expect(strings["Pause internet for ${group} for ${duration}"].localizations.de.stringUnit.value).toBe("Internet für ${group} für ${duration} pausieren");
    expect(Object.keys(strings)).toHaveLength(7);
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
