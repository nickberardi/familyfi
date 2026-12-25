#!/usr/bin/env node
/**
 * Write the text in `src/i18n` as the files native code reads: Apple String Catalogs and Android
 * string resources.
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
 * An `android` output is a `res` folder, which gets a `familyfi_words.xml` for each language.
 */
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const TEXT = path.resolve(import.meta.dirname, "../../src/i18n");
const ANDROID_FILE = "familyfi_words.xml";

// package.json names no module type, so plain Node would guess languages.ts's and warn about it.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    return specifier.endsWith("/languages.ts") ? { ...found, format: "module-typescript" } : found;
  },
});
const { LANGUAGES } = await import("../../src/i18n/languages.ts");
hooks.deregister();

/** The languages to write, each followed by its regions, which are the folders named for them. */
function languagesToWrite(includeDraft, text) {
  const folders = fs.readdirSync(text).sort();
  return LANGUAGES.filter(({ status }) => includeDraft || status === "released").flatMap(({ tag }) => [
    tag,
    ...folders.filter((folder) => folder.startsWith(`${tag}-`)),
  ]);
}

/** An area's text in one language: its region over its language over English, as `tableFor` layers it. */
function readArea(area, language, text) {
  const layers = [...new Set(["en", language.split("-")[0], language])];
  return Object.assign(
    {},
    ...layers.map((layer) => {
      const file = path.join(text, layer, `${area}.json`);
      return layer === "en" || fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    }),
  );
}

/**
 * An area's entries in one language, each `{ key, values, text }` or, for a count, `{ key, values,
 * forms }`. `values` names what the entry takes, in the order native code passes it: the count, then
 * the rest as the English has them.
 */
function readEntries(area, language, text) {
  const forms = (table) => {
    const entries = new Map();
    for (const [name, value] of Object.entries(table)) {
      const [, key, form] = name.match(/^(.+)_(zero|one|two|few|many|other)$/) ?? [null, name, null];
      entries.set(key, { ...entries.get(key), [form ?? "text"]: value });
    }
    return entries;
  };
  const translated = forms(readArea(area, language, text));
  return [...forms(readArea(area, "en", text))].map(([key, english]) => {
    const used = Object.values(english).flatMap((each) => [...each.matchAll(/\{\{(.+?)\}\}/g)].map((match) => match[1]));
    const counted = !("text" in english);
    const values = [...new Set(counted || used.includes("count") ? ["count", ...used] : used)];
    const { text: plain, ...plurals } = translated.get(key);
    return { key, values, ...(counted ? { forms: plurals } : { text: plain }), where: `${language} ${area}.${key}` };
  });
}

/** `text` as a format string. Text without values is never formatted, so its `%` stays single. */
function formatString({ values, where }, text, specifier) {
  if (!values.length && !text.includes("{{")) return text;
  return text.replaceAll("%", "%%").replace(/\{\{(.+?)\}\}/g, (_, name) => {
    const index = values.indexOf(name);
    if (index === -1) throw new Error(`${where} uses {{${name}}}, which its English does not`);
    return `%${index + 1}$${specifier(name)}`;
  });
}

const mapValues = (object, change) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value)]));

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
        string.localizations[language] = entry.forms ? { variations: { plural: mapValues(entry.forms, unit) } } : unit(entry.text);
      }
    }
  }
  return `${JSON.stringify({ sourceLanguage: "en", strings, version: "1.0" }, null, 2)}\n`;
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

/** One language's Android string resources, under names like `familyfi_lengths_hours`. */
export function androidStrings(areas, language, text = TEXT) {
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
  return JSON.parse(fs.readFileSync(manifest, "utf8")).outputs.flatMap(({ out, format, areas }) => {
    const target = path.resolve(outRoot, out);
    if (format === "xcstrings") return [{ file: target, content: xcstrings(areas, languages, text) }];
    if (format !== "android") throw new Error(`${out}: unknown format ${format}`);
    const files = languages.map((language) => ({
      file: path.join(target, androidFolder(language), ANDROID_FILE),
      content: androidStrings(areas, language, text),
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
