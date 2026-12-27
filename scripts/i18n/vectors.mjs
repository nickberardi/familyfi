#!/usr/bin/env node
/**
 * Write a language's examples into the shared files the apps' TypeScript, Swift and Kotlin are tested
 * against (`tests/fixtures/*-vectors.json`): what FamilyFi's own code says in it, for the cases German
 * has. Read what it wrote before you commit it, since every client is then held to it. Run it again
 * after the language's text changes; its old examples are replaced. The answers to an ask (`answers` in
 * the alerts' file) are written for every language each time.
 *
 *   node scripts/i18n/vectors.mjs <language>
 */
import fs from "node:fs";
import path from "node:path";
import { runnerImport } from "vite";

import { LANGUAGES, readJson } from "./text.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const file = (name) => path.join(ROOT, `tests/fixtures/${name}-vectors.json`);
const pretty = (data) => `${JSON.stringify(data, null, 2)}\n`;

/** FamilyFi's own TypeScript, which plain Node can't load for its `@/` imports. */
async function load(module) {
  const config = { root: ROOT, configFile: false, logLevel: "error", resolve: { alias: { "@": path.join(ROOT, "src") } } };
  return (await runnerImport(path.join(ROOT, "src", module), config)).module;
}

/** As JSON has it, without undefined fields. */
const plain = (value) => JSON.parse(JSON.stringify(value));

const order = LANGUAGES.map(({ tag }) => tag);
/** The cases with the language's own in place of its old ones: English and German first, then the list's order. */
function withCases(vectors, language, made) {
  const place = (tag) => Math.max(order.indexOf(tag ?? "en"), order.indexOf("de"));
  return [...vectors.filter((vector) => vector.language !== language), ...made].sort((a, b) => place(a.language) - place(b.language));
}

function displayCases(vectors, language, wordsFor, runners) {
  const size = ({ input, expected }) => JSON.stringify([input, expected]).length;
  const shortest = new Map();
  for (const vector of vectors.filter((each) => each.language === "de")) {
    const kept = shortest.get(vector.fn);
    if (!kept || size(vector) < size(kept)) shortest.set(vector.fn, vector);
  }
  const name = new Intl.DisplayNames(["en"], { type: "language" }).of(language);
  const input = (fn, title) => vectors.find((vector) => vector.fn === fn && vector.name === title).input;
  return [...shortest.values()]
    .sort((a, b) => size(a) - size(b))
    .map((german) => {
      const words = wordsFor(language, german.hour12);
      const made = { ...german, name: german.name.replace("German", name), language };
      // The one function whose input is text FamilyFi wrote: a sheet's choices, and the last one made.
      if (german.fn === "withCustomChoices") {
        const sheet = input("pauseSheetOptions", "pause on a school night, in German");
        const recent = input("pauseSheetCustom", "for a duration from now, in German");
        const windows = [{ ...sheet.windows[0], end: "07:00" }];
        made.input = plain({ options: runners.pauseSheetOptions({ ...sheet, now: recent.now, windows }, words), recent: runners.pauseSheetCustom(recent, words) });
      }
      return { ...made, expected: plain(runners[german.fn](made.input, words)) };
    });
}

async function write(language) {
  const { wordsFor } = await load("i18n/tables.ts");
  const { RUNNERS } = await load("lib/display-vectors.ts");
  const { alertText } = await load("lib/alert-copy.ts");
  const { askCard } = await load("lib/ask-alert.ts");
  const lengths = await load("lib/lengths.ts");
  const words = wordsFor(language, false);

  const display = readJson(file("display"));
  display.vectors = withCases(display.vectors, language, displayCases(display.vectors, language, wordsFor, RUNNERS));

  const alerts = readJson(file("alert"));
  for (const { envelope, texts } of [...alerts.cases, ...alerts.meCases]) texts[language] = plain(alertText(envelope.k, envelope.d, null, words));
  // What a yes gave, with its end: every language's, English too, on a 24-hour clock unless the case says 12.
  const { now: at, timeZone: zone, cases: answered } = alerts.answers;
  for (const answer of answered) {
    const phone = { now: new Date(at), timeZone: zone, blocksApps: answer.blocksApps ?? false };
    answer.texts = Object.fromEntries(order.map((tag) => [tag, plain(alertText("ask.answered", answer.data, phone, wordsFor(tag, answer.hour12 ?? false)))]));
  }

  const cards = readJson(file("ask-card"));
  for (const { data, timeZone, now, texts } of cards.cards) texts[language] = plain(askCard(data, timeZone, new Date(now), words));

  const length = readJson(file("length"));
  const made = length.vectors
    .filter((vector) => vector.language === "de")
    .map((german) => ({ ...german, language, expected: lengths[german.fn](german.minutes, wordsFor(language)) }));
  const line = (vector) => `    { ${Object.entries(vector).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(", ")} }`;
  const lines = withCases(length.vectors, language, made).map(line).join(",\n");

  fs.writeFileSync(file("display"), pretty(display));
  fs.writeFileSync(file("alert"), pretty(alerts));
  fs.writeFileSync(file("ask-card"), pretty(cards));
  fs.writeFileSync(file("length"), `{\n  "version": ${length.version},\n  "vectors": [\n${lines}\n  ]\n}\n`);
}

const [language] = process.argv.slice(2);
// English and German are written by hand, and are where the cases come from.
if (["en", "de"].includes(language) || !order.includes(language)) {
  console.error(`Name a language src/i18n/languages.ts lists, other than English and German: node scripts/i18n/vectors.mjs fr`);
  process.exit(1);
}
await write(language);
for (const name of ["display", "alert", "ask-card", "length"]) console.log(path.relative(process.cwd(), file(name)));
