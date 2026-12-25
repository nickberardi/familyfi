/**
 * docs/design.md and its reference pages under docs/design/ are the design system's source of
 * truth, so what they name has to exist. This fails when one names a file path, links a page, or
 * names a component that the repository no longer has: a component removed or renamed without
 * its sentence in the design documents being updated.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../..");

/** Names the documents use for things that live outside this repository, and where. */
const ELSEWHERE = new Map<string, string>([
  ["Pressable", "React Native"],
  ["Text", "React Native"],
  ["View", "React Native"],
  ["Link", "Next.js"],
  ["Sheet", "familyfi-mobile"],
  ["ShortcutsLink", "Apple's Shortcuts button, in familyfi-mobile"],
  ["src/design/motion.ts", "familyfi-mobile"],
  ["src/tv", "familyfi-mobile-me"],
  ["ActionRow", "the design project's name for a part the code does not have"],
  ["EditorPage", "the design project's name for the editor page layout"],
  ["ScheduleBar", "the design project's name for the day timeline"],
]);

/** Where a component or a type the documents name is declared. */
const SOURCE_ROOTS = ["src/ui", "src/components", "src/app", "src/lib"];
const SOURCE_FILE = /\.(ts|tsx)$/;
const PATH = /^(src|tests|scripts|public|prisma|docs|native|mcp|openapi)\/[\w./@()[\]-]+$/;
const COMPONENT = /^[A-Z][a-z]+(?:[A-Z][a-z0-9]*)+$|^[A-Z][a-z]{2,}$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(full);
    return SOURCE_FILE.test(entry.name) ? [full] : [];
  });
}

const sources = SOURCE_ROOTS.flatMap((root) => sourceFiles(path.join(repoRoot, root)));
const sourceText = sources.map((file) => readFileSync(file, "utf8")).join("\n");
const fileNames = new Set(sources.map((file) => path.basename(file).replace(/\.[^.]+$/, "")));

function isDeclared(name: string): boolean {
  if (fileNames.has(name)) return true;
  return new RegExp(`\\b(function|const|class|type|interface|enum|struct|let|var)\\s+${name}\\b`).test(sourceText);
}

const pages = [
  "docs/design.md",
  ...readdirSync(path.join(repoRoot, "docs/design"))
    .filter((name) => name.endsWith(".md"))
    .map((name) => `docs/design/${name}`),
];

describe.each(pages)("%s", (page) => {
  const text = readFileSync(path.join(repoRoot, page), "utf8");
  const quoted = [...new Set([...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]))].filter(
    (value) => !ELSEWHERE.has(value),
  );

  it("names only file paths that exist", () => {
    const missing = quoted.filter((value) => PATH.test(value) && !existsSync(path.join(repoRoot, value)));
    expect(missing).toEqual([]);
  });

  it("links only pages that exist", () => {
    const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
      .map((match) => match[1].replace(/#.*$/, ""))
      .filter((link) => link !== "" && !/^[a-z]+:/i.test(link));
    const missing = links.filter((link) => !existsSync(path.resolve(repoRoot, path.dirname(page), link)));
    expect(missing).toEqual([]);
  });

  it("names only components the code has", () => {
    const missing = quoted.filter((value) => COMPONENT.test(value) && !isDeclared(value));
    expect(missing).toEqual([]);
  });
});

describe("the names kept as living elsewhere", () => {
  it.each([...ELSEWHERE.keys()])("%s is still named and still not here", (name) => {
    const named = pages.some((page) => readFileSync(path.join(repoRoot, page), "utf8").includes(`\`${name}\``));
    expect(named, "a design document still names it").toBe(true);
    const here = PATH.test(name) ? existsSync(path.join(repoRoot, name)) : isDeclared(name);
    expect(here, "it is not in this repository").toBe(false);
  });
});
