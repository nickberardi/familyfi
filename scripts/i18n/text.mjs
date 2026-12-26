/**
 * Reading the text in `src/i18n`, for the scripts beside this one. It uses only Node's own modules,
 * since `render.mjs` runs before any install.
 */
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";

// package.json names no module type, so plain Node would guess languages.ts's and warn about it.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    return specifier.endsWith("/languages.ts") ? { ...found, format: "module-typescript" } : found;
  },
});
export const { LANGUAGES } = await import("../../src/i18n/languages.ts");
hooks.deregister();

/** A language's regions, which are the folders named for them. */
export function regionsOf(tag, text) {
  return fs.readdirSync(text).filter((folder) => folder.startsWith(`${tag}-`)).sort();
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error.message}`, { cause: error });
  }
}

/** One file's text, or null when the language or region has none for that area. */
export function readTable(text, language, area) {
  const file = path.join(text, language, `${area}.json`);
  return fs.existsSync(file) ? readJson(file) : null;
}

/** Every area's text in one language, as `[area.key, value]`, a plural form's suffix kept on its key. */
export function readText(text, language) {
  const folder = path.join(text, language);
  const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((file) => file.endsWith(".json")) : [];
  return files.sort().flatMap((file) => {
    const area = path.basename(file, ".json");
    return Object.entries(readTable(text, language, area)).map(([key, value]) => [`${area}.${key}`, value]);
  });
}

/** A table's entries by key, each `{ text }` or, for a count, its plural forms: `{ one, other }`. */
export function entriesOf(table) {
  const entries = new Map();
  for (const [name, value] of Object.entries(table)) {
    const [, key, form] = name.match(/^(.+)_(zero|one|two|few|many|other)$/) ?? [null, name, null];
    entries.set(key, { ...entries.get(key), [form ?? "text"]: value });
  }
  return entries;
}

/** A placeholder, its name captured without the spaces and unescape mark i18next allows: `{{- count }}`. */
export const PLACEHOLDER = /\{\{-?\s*(.+?)\s*\}\}/g;

/** The names of the values some text takes, in order: `length` for `{{length}}`. */
export function valueNames(text) {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1]);
}
