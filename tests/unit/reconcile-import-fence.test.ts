import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sync reaches providers only through the plugin interface (issue 618): `reconciliation.ts` imports
 * nothing under `src/server/unifi/` or `src/server/plugins/unifi/`, type-only imports and re-exports
 * included. What it needs from the UniFi provider comes through `src/server/plugins/registry.ts`.
 */
const SOURCE = readFileSync(join(__dirname, "..", "..", "src", "server", "reconciliation.ts"), "utf8");
const FENCED = [/^(\.\/|@\/server\/)unifi\//, /^(\.\/|@\/server\/)plugins\/unifi\//];

function fencedImports(source: string): string[] {
  const specifiers = [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g)].map((match) => match[1]!);
  return specifiers.filter((specifier) => FENCED.some((pattern) => pattern.test(specifier)));
}

describe("the reconcile import fence", () => {
  it("keeps reconciliation.ts off UniFi modules", () => {
    expect(fencedImports(SOURCE)).toEqual([]);
  });

  it("catches each way of importing a fenced path", () => {
    expect(
      fencedImports(
        [
          'import { a } from "./unifi/drift";',
          'import type { B } from "@/server/unifi/types";',
          'export { c } from "./plugins/unifi/records";',
          'const d = await import("./plugins/unifi/health");',
          'import "./unifi/mock";',
          'import { e } from "./plugins/registry";',
          'import { f } from "./filters/plugins/unifi/plugin";',
        ].join("\n"),
      ),
    ).toEqual(["./unifi/drift", "@/server/unifi/types", "./plugins/unifi/records", "./plugins/unifi/health", "./unifi/mock"]);
  });
});
