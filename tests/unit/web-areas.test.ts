/**
 * A page is sent only the text in `WEB_AREAS`. An entry outside it would show its key, so this follows
 * the imports of every page and component and fails on a key from any other area.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { WEB_AREAS } from "@/i18n/areas";
import { ENGLISH_TABLE } from "@/i18n/english";
import { tableFor } from "@/i18n/tables";
import { importSpecifiers, repoRoot, resolveLocal, srcRoot, walk } from "../helpers/imports";

const rel = (file: string) => path.relative(repoRoot, file);

/** Every file the web's pages and components reach. Server code draws with every area, so it isn't followed. */
function webFiles(): string[] {
  const api = path.join(srcRoot, "app/api") + path.sep;
  const server = path.join(srcRoot, "server") + path.sep;
  const roots = [...walk(path.join(srcRoot, "app")), ...walk(path.join(srcRoot, "components"))];
  const found = new Set(roots.filter((file) => /\.tsx?$/.test(file) && !file.startsWith(api)));
  for (const file of found) {
    for (const specifier of importSpecifiers(readFileSync(file, "utf8"))) {
      if (!/^[.@]\/|^\.\.\//.test(specifier)) continue;
      const next = resolveLocal(file, specifier);
      if (next && /\.tsx?$/.test(next) && !next.startsWith(server)) found.add(next);
    }
  }
  return [...found];
}

/** The entries `source` names, as `area.key`; a key it builds counts by its start (`countries.${code}`). It can't see an area joined from a variable, such as `"phone." + name` or `${area}.title`. */
function keysIn(source: string): { area: string; key: string }[] {
  return [...source.matchAll(/["'`]([a-z]+)\.([A-Za-z]\w*)?(?=(["'`]|\$\{))/g)].flatMap(([, area, start = "", end]) => {
    const entries = Object.keys(ENGLISH_TABLE[area as keyof typeof ENGLISH_TABLE] ?? {});
    const real = end === "${" ? entries.some((key) => key.startsWith(start)) : entries.some((key) => key.replace(/_(zero|one|two|few|many|other)$/, "") === start);
    return real ? [{ area: area!, key: `${area}.${start}` }] : [];
  });
}

const outside = (source: string) => keysIn(source).filter(({ area }) => !(WEB_AREAS as readonly string[]).includes(area)).map(({ key }) => key);

describe("the text a page is sent", () => {
  const files = webFiles();

  it("holds every area the web's code reads, and no area it doesn't", () => {
    // The walk reaches the shared code, or the check below would pass on nothing.
    expect(files.map(rel)).toEqual(expect.arrayContaining(["src/ui/RuleCard.tsx", "src/ui/AddMemberField.web.tsx", "src/lib/rules.ts", "src/lib/connection-routes.ts"]));
    expect(files.flatMap((file) => outside(readFileSync(file, "utf8")).map((key) => `${rel(file)}: ${key}`))).toEqual([]);
    const read = new Set(files.flatMap((file) => keysIn(readFileSync(file, "utf8")).map(({ area }) => area)));
    expect([...read].sort()).toEqual([...WEB_AREAS].sort());
  });

  it("leaves out the server's errors, which it sends already written", () => {
    expect(ENGLISH_TABLE).toHaveProperty("errors");
    expect(WEB_AREAS).not.toContain("errors");
    expect(tableFor("de", WEB_AREAS)).not.toHaveProperty("errors");
  });

  it("sees a key from an app's own area, whole, plural or built", () => {
    const [, menu] = /^\{"(\w+)"/.exec(JSON.stringify(ENGLISH_TABLE.phone))!;
    expect(outside(`t("phone.${menu}")`)).toEqual([`phone.${menu}`]);
    expect(outside("t(`intents.${name}`)")).toEqual(["intents."]);
    expect(outside('t("lengths.hours", { count })')).toEqual([]);
    expect(outside('kind === "me.protection"')).toEqual([]);
  });
});

describe("the lint rule for ENGLISH", async () => {
  const eslint = new ESLint({ cwd: repoRoot });
  // The first file ESLint reads loads its configuration and every plugin: done here, before any test's own time starts.
  await eslint.lintText("export {};\n", { filePath: path.join(repoRoot, "src/lib/rules.ts") });
  const refused = async (file: string, source: string) => {
    const [result] = await eslint.lintText(source, { filePath: path.join(repoRoot, file) });
    return result!.messages.some((message) => message.ruleId === "no-restricted-imports");
  };
  const english = (from: string) => `import { ENGLISH } from "${from}";\nexport const off = ENGLISH.t("waits.off");\n`;

  // The browser and the apps share this code.
  it.each(["src/lib/rules.ts", "src/ui/RuleCard.tsx", "src/components/pair/RouteForm.tsx"])("keeps %s from importing every English sentence", async (file) => {
    expect(await refused(file, english("@/i18n/english"))).toBe(true);
    expect(await refused(file, english("../i18n/english"))).toBe(true);
    expect(await refused(file, 'import { wordsFor } from "@/i18n/tables";\nexport const off = wordsFor("en");\n')).toBe(true);
  });

  it.each(["src/server/checkup.ts", "src/app/layout.tsx", "scripts/x.ts", "tests/unit/x.test.ts"])("allows it in %s", async (file) => {
    expect(await refused(file, english("@/i18n/english"))).toBe(false);
  });

  it("allows words.ts everywhere", async () => {
    expect(await refused("src/lib/rules.ts", 'import type { Words } from "@/i18n/words";\nexport type A = Words;\n')).toBe(false);
  });
});
