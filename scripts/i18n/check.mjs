#!/usr/bin/env node
/**
 * Check that the translations in `src/i18n` are complete and current, and that a file whose text has
 * moved there holds none of its own.
 *
 *   node scripts/i18n/check.mjs     print each problem and fail if there is one
 *   node scripts/i18n/check.mjs --accept <language> [<key>...]
 *                                   record the current English as what that language's text was made
 *                                   from, for the keys named (`waits.off`) or, with none, for all
 *
 * `src/i18n/fingerprints/<language>.json` holds that record, a hash for each entry, so a change to
 * the English shows which translations need another look. A region's files have none: they hold only
 * what differs from their language. `moved.json` lists the files whose text has moved; it only grows.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

import { entriesOf, LANGUAGES, readJson, readTable, regionsOf, valueNames } from "./text.mjs";

/** TypeScript, loaded by `literalText`: most of a run's time, and accepting a translation needs none of it. */
let ts;

/** The names i18next's `t` reads as its own options (`TOptionsBase`); `count` is meant to be one. */
const OPTIONS = new Set(
  `context fallbackLng interpolation joinArrays keyPrefix keySeparator lng lngs ns nsSeparator ordinal postProcess
  replace returnDetails returnObjects skipInterpolation`.split(/\s+/),
);

const ROOT = path.resolve(import.meta.dirname, "../..");
const MOVED = readJson(path.join(import.meta.dirname, "moved.json"));

/** Every area's text in one language, as `[area.key, value]`, a plural form's suffix kept on its key. */
function readText(text, language) {
  const folder = path.join(text, language);
  const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((file) => file.endsWith(".json")) : [];
  return files.sort().flatMap((file) => {
    const area = path.basename(file, ".json");
    return Object.entries(readTable(text, language, area)).map(([key, value]) => [`${area}.${key}`, value]);
  });
}

const isBlank = ([, value]) => !value.trim();

const readEnglish = (text) => entriesOf(Object.fromEntries(readText(text, "en")));

/** A language's entries by `area.key`. A blank is no entry: nobody wrote it yet. */
function readEntries(text, language) {
  return entriesOf(Object.fromEntries(readText(text, language).filter((each) => !isBlank(each))));
}

function blankProblems(text, language, fix) {
  return readText(text, language).filter(isBlank).map(([key]) => `${language} ${key}: blank; ${fix}`);
}

const areaOf = (key) => key.slice(0, key.indexOf("."));
const formKey = (key, form) => (form === "text" ? key : `${key}_${form}`);
const braced = (names) => names.map((name) => `{{${name}}}`).join(", ");

/** The plural forms a language needs for the counts FamilyFi shows: whole numbers, to a day's minutes. */
function pluralForms(language) {
  const rules = new Intl.PluralRules(language);
  return new Set(Array.from({ length: 1441 }, (_, count) => rules.select(count)));
}

function fingerprint(forms) {
  const sorted = Object.entries(forms).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex").slice(0, 16);
}

const fingerprintFile = (text, language) => path.join(text, "fingerprints", `${language}.json`);

function readFingerprints(text, language) {
  const file = fingerprintFile(text, language);
  return fs.existsSync(file) ? readJson(file) : {};
}

/** The English entries whose placeholders `t` would take for its options and not show; the other languages follow them. */
function optionProblems(english) {
  return [...english].flatMap(([key, forms]) => {
    const names = [...new Set(Object.values(forms).flatMap(valueNames))].filter((name) => OPTIONS.has(name) || name.startsWith("defaultValue"));
    return names.length ? [`en ${key}: placeholder ${braced(names)} is an option of i18next's t(); give it another name in every language`] : [];
  });
}

/** What is wrong with the entries a language or region has, whatever it lacks. */
function entryProblems(language, entries, english) {
  return [...entries].flatMap(([key, forms]) => {
    const source = english.get(key);
    const names = new Set(source && Object.values(source).flatMap(valueNames));
    return Object.entries(forms).filter((each) => !isBlank(each)).flatMap(([form, value]) => {
      const where = `${language} ${formKey(key, form)}`;
      // An entry is either plain or a count in every language.
      if (!source || "text" in source !== (form === "text")) return [`${where}: not in English; remove it, or correct its key`];
      const used = valueNames(value);
      const unknown = used.filter((name) => !names.has(name));
      const lost = [...names].filter((name) => !used.includes(name));
      return [
        ...(lost.length ? [`${where}: placeholder ${braced(lost)} is missing from "${value}"`] : []),
        ...(unknown.length ? [`${where}: placeholder ${braced(unknown)} is not in the English`] : []),
      ];
    });
  });
}

/** What a language lacks: entries, and plural forms of those it has. */
function missingProblems({ tag, status }, entries, english) {
  const needed = pluralForms(tag);
  const begun = new Set([...entries.keys()].map(areaOf));
  return [...english].flatMap(([key, source]) => {
    const forms = entries.get(key);
    // A draft is translated an area at a time.
    if (!forms) return status === "released" || begun.has(areaOf(key)) ? [`${tag} ${key}: missing; add its translation of ${quoted(source)}`] : [];
    if ("text" in source) return "text" in forms ? [] : [`${tag} ${key}: missing; add its translation of ${quoted(source)}`];
    return [...needed].filter((form) => !(form in forms)).map((form) => `${tag} ${key}: plural form "${form}" is missing; add ${formKey(key, form)}`);
  });
}

const quoted = (forms) => Object.values(forms).map((value) => `"${value}"`).join(" / ");

/** The regions of a language with their own text for each key, by key. No record is kept of theirs. */
function overrides(tag, text) {
  const regions = regionsOf(tag, text).map((region) => ({ region, entries: readEntries(text, region) }));
  return (key) => regions.filter(({ entries }) => entries.has(key)).map(({ region }) => region).join(", ");
}

function staleProblems(tag, entries, english, text) {
  const recorded = readFingerprints(text, tag);
  const regionsWith = overrides(tag, text);
  return [...entries.keys()].flatMap((key) => {
    const source = english.get(key);
    if (!source || recorded[key] === fingerprint(source)) return [];
    const why = recorded[key] ? "out of date; its English is now" : "no record of the English it was made from, which is now";
    const regions = regionsWith(key);
    const update = regions ? `Update the translation, and its own text in ${regions},` : "Update the translation";
    return [`${tag} ${key}: ${why} ${quoted(source)}. ${update} if it needs it, then run pnpm run i18n:accept ${tag} ${key}`];
  });
}

/** Whether a node's text is for the code, not a person: a type, an import, a key, a class name. */
function isForCode(node) {
  const { parent } = node;
  if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return true;
  // "use client"
  if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression)) return true;
  if (ts.isJsxAttribute(node)) return /^(className|testID|data-testid)$/.test(node.name.getText());
  if (ts.isStringLiteral(node) && (parent.name === node || (ts.isElementAccessExpression(parent) && parent.argumentExpression === node))) return true;
  // The key in t("area.key") or words.t("area.key").
  return ts.isCallExpression(parent) && parent.arguments[0] === node && /(^|\.)t$/.test(parent.expression.getText());
}

/** The text a node draws, with `{…}` for each value in it, or null when it is not text. */
function textOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `{…}${span.literal.text}`).join("");
  // JSX drops a line break and the indent around it.
  if (ts.isJsxText(node)) return node.text.replace(/^\s*\n\s*|\s*\n\s*$/g, "");
  return null;
}

/** The text a source file writes itself, as `{ line, text }`: a letter, and a space or a leading capital. */
export function literalText(file, source) {
  ts ??= createRequire(import.meta.url)("typescript");
  const found = [];
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    if (isForCode(node)) return;
    const text = textOf(node);
    if (text !== null && /\p{L}/u.test(text) && /\s|^\p{Lu}/u.test(text)) {
      const start = ts.isJsxText(node) ? node.pos + node.text.search(/\S/) : node.getStart();
      found.push({ line: parsed.getLineAndCharacterOfPosition(start).line + 1, text: text.trim().replace(/\s+/g, " ") });
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(parsed, visit);
  return found;
}

function literalProblems(root) {
  return MOVED.flatMap((name) => {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) return [`${name}: not found; if it was renamed, correct scripts/i18n/moved.json`];
    return literalText(file, fs.readFileSync(file, "utf8")).map(
      ({ line, text }) => `${name}:${line}: literal text "${text}"; move it to src/i18n and read it with t()`,
    );
  });
}

/** What is wrong with the text under `root`, a line each; empty when all is well. */
export function problems(root, languages = LANGUAGES) {
  const text = path.join(root, "src/i18n");
  const english = readEnglish(text);
  return [
    ...blankProblems(text, "en", "write its text"),
    ...optionProblems(english),
    ...languages.flatMap((language) => {
      const { tag } = language;
      const entries = tag === "en" ? english : readEntries(text, tag);
      return [
        ...missingProblems(language, entries, english),
        ...entryProblems(tag, entries, english),
        ...(tag === "en" ? [] : staleProblems(tag, entries, english, text)),
        ...regionsOf(tag, text).flatMap((region) => [
          ...blankProblems(text, region, `remove it, so that the ${tag} text is used`),
          ...entryProblems(region, readEntries(text, region), english),
        ]),
      ];
    }),
    ...literalProblems(root),
  ];
}

/**
 * Record the current English for the entries `language` has: those `named`, or all of them. Returns
 * the keys whose record changed.
 */
export function accept(root, language, named = [], languages = LANGUAGES) {
  const translated = languages.map(({ tag }) => tag).filter((tag) => tag !== "en");
  if (!translated.includes(language)) throw new Error(`${language} is not a translated language; choose from: ${translated.join(", ")}`);
  const text = path.join(root, "src/i18n");
  const english = readEnglish(text);
  const entries = readEntries(text, language);
  const refused = named.flatMap((key) => {
    if (!english.has(key)) return [`${key} is not in English`];
    return entries.has(key) ? [] : [`${key} has no ${language} translation`];
  });
  if (refused.length) throw new Error(`Nothing accepted: ${refused.join("; ")}`);
  const before = readFingerprints(text, language);
  const accepted = named.length ? named : [...entries.keys()].filter((key) => english.has(key));
  const current = Object.fromEntries(accepted.map((key) => [key, fingerprint(english.get(key))]));
  // With no keys named, the record of an entry that is gone goes too.
  const all = named.length ? { ...before, ...current } : current;
  const keys = Object.keys(all).sort();
  const after = Object.fromEntries(keys.map((key) => [key, all[key]]));
  const file = fingerprintFile(text, language);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`);
  return keys.filter((key) => after[key] !== before[key]);
}

function run(language, keys, root) {
  if (language === undefined) {
    const found = problems(root);
    for (const line of found) console.error(line);
    return found.length ? 1 : 0;
  }
  const changed = accept(root, language, keys);
  const regionsWith = overrides(language, path.join(root, "src/i18n"));
  const names = changed.map((key) => (regionsWith(key) ? `${key} (read ${regionsWith(key)} too)` : key));
  console.log(names.length ? `${language}: accepted ${names.join(", ")}` : `${language}: nothing to accept`);
  return 0;
}

/** The command line, on the text under `root`. Returns the exit code. */
export function main(args, root = ROOT) {
  let parsed;
  try {
    parsed = parseArgs({ args, options: { accept: { type: "string" } }, allowPositionals: true });
    if (parsed.values.accept === undefined && parsed.positionals.length) throw new Error("Keys go after --accept <language>");
  } catch (error) {
    console.error(`${error.message}\nusage: check.mjs [--accept <language> [<key>...]]`);
    return 2;
  }
  try {
    return run(parsed.values.accept, parsed.positionals, root);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
