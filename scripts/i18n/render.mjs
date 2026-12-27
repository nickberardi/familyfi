#!/usr/bin/env node
/**
 * Write the text in `src/i18n` as the files native code reads: Apple String Catalogs, Android
 * string resources, and the Swift and Kotlin that know FamilyFi's own rule names.
 *
 *   node scripts/i18n/render.mjs <manifest.json>    write every file
 *     --check              write nothing; fail when a file differs from its render
 *     --include-draft      draft languages too, to try one out; never commit the result
 *     --out-root <dir>     write under this folder instead of the manifest's
 *
 * The apps run this file from `vendor/familyfi` with their own manifest; the text is always this
 * repository's. It uses only Node's own modules, so it runs before any install. A manifest lists
 * outputs; paths are relative to the manifest:
 *
 *   { "outputs": [
 *     { "out": "watch/FamilyFiWords.xcstrings", "format": "xcstrings", "areas": ["lengths"] },
 *     { "out": "android/src/main/res", "format": "android", "areas": ["lengths"] }
 *   ] }
 *
 * An `android` output is a `res` folder, which gets a `familyfi_words.xml` for each language. Its
 * `filled` names strings a manifest reads, which can't pass a value, each as an entry and its values:
 * `"filled": { "familyfi_tile_2": ["groups.tileNameNumber", 2] }`. Three formats take no areas:
 *
 *   appshortcuts  `AppShortcuts.xcstrings`, what people say to Siri: a line of `siri.phrases*` each
 *   summaries     a String Catalog of `siri.summary*`, for `Summary(_:table:)` to name by its file
 *   known-names   `FFKnownNames.swift` or `.kt`, by the output's name: the sign of a rule by its name
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { entriesOf, LANGUAGES, PLACEHOLDER, readJson, readTable, regionsOf, valueNames } from "./text.mjs";

const TEXT = path.resolve(import.meta.dirname, "../../src/i18n");
const ANDROID_FILE = "familyfi_words.xml";
/** The names with a sign of their own, as `windowSign` in `src/lib/ask-alert.ts` gives them. */
const SIGNS = { bedtime: "moon", homeworkTime: "book" };

/** The languages to write, each followed by its regions. */
function languagesToWrite(includeDraft, text) {
  return LANGUAGES.filter(({ status }) => includeDraft || status === "released").flatMap(({ tag }) => [
    tag,
    ...regionsOf(tag, text),
  ]);
}

/** An area's text in one language: its region over its language over English, as `tableFor` layers it. */
function readArea(area, language, text) {
  const layers = [...new Set(["en", language.split("-")[0], language])];
  const tables = layers.map((layer) => readTable(text, layer, area));
  if (!tables[0]) throw new Error(`src/i18n/en has no ${area}.json`);
  return Object.assign({}, ...tables);
}

/**
 * An area's entries in one language, each `{ key, values, text }` or, for a count, `{ key, values,
 * forms }`. `values` names what the entry takes, in the order native code passes it: the count, then
 * the rest as the English has them.
 */
function readEntries(area, language, text) {
  const translated = entriesOf(readArea(area, language, text));
  return [...entriesOf(readArea(area, "en", text))].map(([key, english]) => {
    const used = Object.values(english).flatMap(valueNames);
    const counted = !("text" in english);
    const values = [...new Set(counted || used.includes("count") ? ["count", ...used] : used)];
    const { text: plain, ...plurals } = translated.get(key);
    return { key, values, ...(counted ? { forms: plurals } : { text: plain }), where: `${language} ${area}.${key}` };
  });
}

/** `text` as a format string. Text without values is never formatted, so its `%` stays single. */
function formatString({ values, where }, text, specifier) {
  if (!values.length && !text.includes("{{")) return text;
  return text.replaceAll("%", "%%").replace(PLACEHOLDER, (_, name) => {
    const index = values.indexOf(name);
    if (index === -1) throw new Error(`${where} uses {{${name}}}, which its English does not`);
    return `%${index + 1}$${specifier(name)}`;
  });
}

const mapValues = (object, change) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value)]));

/**
 * A count's forms in a String Catalog. Xcode refuses plain variations when none says the number ("Its
 * {{rules}} rule is always on"), so those go in as a value of the string that is picked by the count.
 */
function pluralUnits(forms, unit) {
  const variations = { plural: mapValues(forms, unit) };
  if (Object.values(forms).some((value) => valueNames(value).includes("count"))) return { variations };
  const count = { argNum: 1, formatSpecifier: "lld", variations };
  return { stringUnit: { state: "translated", value: "%#@count@" }, substitutions: { count } };
}

/** A String Catalog of the areas' text, under keys like `lengths.hours`. */
export function xcstrings(areas, languages, text = TEXT) {
  const strings = {};
  for (const area of areas) {
    for (const language of languages) {
      for (const entry of readEntries(area, language, text)) {
        const unit = (value) => ({
          stringUnit: { state: "translated", value: formatString(entry, value, (name) => (name === "count" ? "lld" : "@")) },
        });
        // "manual" keeps Xcode from dropping a key it finds in no Swift literal.
        const string = (strings[`${area}.${entry.key}`] ??= { extractionState: "manual", localizations: {} });
        string.localizations[language] = entry.forms ? pluralUnits(entry.forms, unit) : unit(entry.text);
      }
    }
  }
  return catalog(strings);
}

const catalog = (strings) => `${JSON.stringify({ sourceLanguage: "en", strings, version: "1.0" }, null, 2)}\n`;

/** `{{group}}` as an App Intents catalog has it, `${group}`; the app's name is Apple's `${applicationName}`. */
const intentText = (text) => text.replace(PLACEHOLDER, (_, name) => `\${${name === "app" ? "applicationName" : name}}`);

/** The `siri` entries whose key starts with `prefix`, under their English, each language as `localize` writes it. */
function intentStrings(prefix, languages, text, localize) {
  const siri = (language) => readEntries("siri", language, text).filter(({ key }) => key.startsWith(prefix));
  const written = languages.map((language) => [language, new Map(siri(language).map((entry) => [entry.key, intentText(entry.text)]))]);
  return catalog(
    Object.fromEntries(
      siri("en").map((entry) => [
        intentText(entry.text).split("\n")[0],
        { extractionState: "manual", localizations: Object.fromEntries(written.map(([language, texts]) => [language, localize(texts.get(entry.key))])) },
      ]),
    ),
  );
}

/**
 * The String Catalog of the phrases Siri knows without setup. Apple finds an action's phrases by the
 * first one written in Swift, so the English here starts with that one. A language may have more
 * phrases than English, or fewer.
 */
export const appShortcuts = (languages, text = TEXT) =>
  intentStrings("phrases", languages, text, (phrases) => ({ stringSet: { state: "translated", values: phrases.split("\n") } }));

/** The String Catalog of the sentence each action is in the Shortcuts app, under the English in Swift. */
export const summaries = (languages, text = TEXT) =>
  intentStrings("summary", languages, text, (value) => ({ stringUnit: { state: "translated", value } }));

/**
 * The sign of a rule, by the name it was saved with, in Swift or Kotlin. It holds every language's
 * names, drafts too: they are compared, never shown, and a rule keeps the name another phone gave it.
 */
export function knownNameSigns(language, text = TEXT) {
  const known = readJson(path.join(text, "known-names.json"));
  // A `$` in a Kotlin string starts a value.
  const quoted = (name) => (language === "swift" ? JSON.stringify(name) : JSON.stringify(name).replaceAll("$", "\\$"));
  const cases = Object.entries(SIGNS).map(([name, sign]) => [known[name].map(quoted).join(", "), JSON.stringify(sign)]);
  const about = [
    "// Written by familyfi's scripts/i18n/render.mjs from src/i18n/known-names.json.",
    "/// The sign of a rule or window FamilyFi named itself, by the name it was saved with, in any language.",
  ];
  if (language === "swift") {
    return [
      about[0],
      "",
      about[1],
      "enum FFKnownNames {",
      "  /// \"moon\" or \"book\", or nil for a name with no sign of its own.",
      "  static func sign(_ name: String) -> String? {",
      "    switch name {",
      ...cases.map(([names, sign]) => `    case ${names}: return ${sign}`),
      "    default: return nil",
      "    }",
      "  }",
      "}",
      "",
    ].join("\n");
  }
  return [
    about[0],
    "package com.getfamilyfi.words",
    "",
    about[1].replace("///", "/**") + " */",
    "object FFKnownNames {",
    "  /** \"moon\" or \"book\", or null for a name with no sign of its own. */",
    "  fun sign(name: String): String? = when (name) {",
    ...cases.map(([names, sign]) => `    ${names} -> ${sign}`),
    "    else -> null",
    "  }",
    "}",
    "",
  ].join("\n");
}

/** Text as the content of an Android string resource. */
function androidEscape(text) {
  return text
    .replace(/[\\'"]/g, "\\$&")
    .replace(/^[@?]/, "\\$&")
    .replaceAll("\n", "\\n")
    // Android drops a space at either end and joins several into one.
    .replace(/^ | $|(?<= ) /g, "\\u0020")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;");
}

/** One of an output's `filled` strings: an entry's text with its values in place. */
function filledString(name, [id, ...values], language, text) {
  const [area, key] = id.split(".");
  const entry = readEntries(area, language, text).find((each) => each.key === key);
  if (entry?.text === undefined || entry.values.length !== values.length) throw new Error(`${name}: ${id} does not take ${values.length} values`);
  const filled = entry.text.replace(PLACEHOLDER, (_, value) => String(values[entry.values.indexOf(value)]));
  return `  <string name="${name}">${androidEscape(filled)}</string>`;
}

/** One language's Android string resources, under names like `familyfi_lengths_hours`, and an output's `filled` ones. */
export function androidStrings(areas, language, text = TEXT, filled = {}) {
  const lines = areas.flatMap((area) =>
    readEntries(area, language, text).flatMap((entry) => {
      const name = `familyfi_${area}_${entry.key}`;
      const content = (value) => androidEscape(formatString(entry, value, (name) => (name === "count" ? "d" : "s")));
      if (entry.forms) {
        const items = Object.entries(entry.forms).map(([form, value]) => `    <item quantity="${form}">${content(value)}</item>`);
        return [`  <plurals name="${name}">`, ...items, "  </plurals>"];
      }
      // Without this, the build rejects two percent signs as values with no order.
      const unformatted = !entry.values.length && entry.text.includes("%") ? ' formatted="false"' : "";
      return [`  <string name="${name}"${unformatted}>${content(entry.text)}</string>`];
    }),
  );
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Written by familyfi's scripts/i18n/render.mjs from src/i18n. Change the text there. -->",
    "<resources>",
    "  <!-- The language of this file, whose plurals its text needs; a phone's own can differ. -->",
    `  <string name="familyfi_language">${language}</string>`,
    ...lines,
    ...Object.entries(filled).map(([name, entry]) => filledString(name, entry, language, text)),
    "</resources>",
    "",
  ].join("\n");
}

/** Android's folder for a language: `values`, `values-de`, `values-de-rAT`, `values-b+zh+Hant`. */
function androidFolder(language) {
  if (language === "en") return "values";
  if (/^[a-z]+(-[A-Z]{2})?$/.test(language)) return `values-${language.replace("-", "-r")}`;
  return `values-b+${language.replaceAll("-", "+")}`;
}

/** Every file a manifest asks for, as `{ file, content }`; `content` is null for one that must go. */
export function render(manifest, { includeDraft = false, outRoot = path.dirname(path.resolve(manifest)), text = TEXT } = {}) {
  const languages = languagesToWrite(includeDraft, text);
  return JSON.parse(fs.readFileSync(manifest, "utf8")).outputs.flatMap(({ out, format, areas, filled }) => {
    const target = path.resolve(outRoot, out);
    if (format === "xcstrings") return [{ file: target, content: xcstrings(areas, languages, text) }];
    if (format === "appshortcuts") return [{ file: target, content: appShortcuts(languages, text) }];
    if (format === "summaries") return [{ file: target, content: summaries(languages, text) }];
    if (format === "known-names") return [{ file: target, content: knownNameSigns(path.extname(out) === ".swift" ? "swift" : "kotlin", text) }];
    if (format !== "android") throw new Error(`${out}: unknown format ${format}`);
    const files = languages.map((language) => ({
      file: path.join(target, androidFolder(language), ANDROID_FILE),
      content: androidStrings(areas, language, text, filled),
    }));
    // A language no longer written, such as a draft tried out, would still ship.
    const left = (fs.existsSync(target) ? fs.readdirSync(target) : [])
      .map((folder) => path.join(target, folder, ANDROID_FILE))
      .filter((file) => fs.existsSync(file) && !files.some((each) => each.file === file));
    return [...files, ...left.map((file) => ({ file, content: null }))];
  });
}

function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { check: { type: "boolean" }, "include-draft": { type: "boolean" }, "out-root": { type: "string" } },
  });
  const [manifest] = positionals;
  if (!manifest) {
    console.error("usage: render.mjs <manifest.json> [--check] [--include-draft] [--out-root <dir>]");
    return 2;
  }
  let failed = 0;
  for (const { file, content } of render(manifest, { includeDraft: values["include-draft"], outRoot: values["out-root"] })) {
    const name = path.relative(process.cwd(), file);
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    if (values.check) {
      if (current === content) continue;
      failed++;
      const why = current === null ? "is missing" : content === null ? "is for a language not written here" : "differs from its render";
      console.error(`${name} ${why}; run node scripts/i18n/render.mjs ${manifest}`);
    } else if (content === null) {
      fs.rmSync(file);
      console.log(`${name} removed`);
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
      console.log(name);
    }
  }
  return failed ? 1 : 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
