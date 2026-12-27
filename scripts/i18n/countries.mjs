#!/usr/bin/env node
/**
 * Write a language's `src/i18n/<language>/countries.json`: the name of every country the English file
 * lists, from Node's own list (`Intl.DisplayNames`, which is Unicode's CLDR), but for the few `SHORTER`
 * holds. The names are kept in a file so that every client reads the same ones. Read them after a run:
 * a newer Node may name a country differently. A name corrected in that file goes in `SHORTER` too, or the
 * next run writes Node's back.
 *
 *   node scripts/i18n/countries.mjs <language>
 */
import fs from "node:fs";
import path from "node:path";

import { LANGUAGES, readTable } from "./text.mjs";

const TEXT = path.resolve(import.meta.dirname, "../../src/i18n");

/** Names people use, where Unicode's is the official one. */
const SHORTER = {
  de: { BN: "Brunei", CI: "Elfenbeinküste", CV: "Kap Verde", HK: "Hongkong", MD: "Moldau", MO: "Macau", PS: "Palästinensische Gebiete" },
  es: { CD: "RD Congo", CI: "Costa de Marfil", HK: "Hong Kong", MM: "Myanmar", MO: "Macao", PS: "Territorios Palestinos", RO: "Rumania", SA: "Arabia Saudita", UM: "Islas menores de EE. UU." },
  fr: { HK: "Hong Kong", MM: "Birmanie", MO: "Macao", MU: "Île Maurice", VA: "Vatican", VN: "Vietnam" },
  it: { CC: "Isole Cocos", CD: "Repubblica Democratica del Congo", CG: "Congo", HK: "Hong Kong", MM: "Myanmar", MO: "Macao" },
};

/** Every country's name in a language, by code, in the English file's order. */
export function countryNames(language, text = TEXT) {
  const names = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
  return Object.fromEntries(
    Object.keys(readTable(text, "en", "countries")).map((code) => {
      const name = SHORTER[language]?.[code] ?? names.of(code);
      if (!name) throw new Error(`Node has no ${language} name for ${code}`);
      return [code, name];
    }),
  );
}

if (import.meta.main) {
  const [language] = process.argv.slice(2);
  // English is written by hand, and is where the codes come from.
  if (language === "en" || !LANGUAGES.some(({ tag }) => tag === language)) {
    console.error("Name a language other than English: node scripts/i18n/countries.mjs de");
    process.exit(1);
  }
  const file = path.join(TEXT, language, "countries.json");
  fs.writeFileSync(file, `${JSON.stringify(countryNames(language), null, 2)}\n`);
  console.log(path.relative(process.cwd(), file));
}
