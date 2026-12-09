import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Provider settings (issue 606 part B): the old `Household` columns for UniFi, the content filter
 * plugin and the tier override are read only where they were read before `ProviderSetting` came, and
 * those places move to `src/server/plugins/settings.ts` one by one. No new file reads them.
 */
const ROOT = join(__dirname, "..", "..");
const LEGACY_COLUMNS =
  /\bunifi(Mode|BaseUrl|ConsoleId|SiteId|SiteName|KeyCiphertext|KeyIv|KeyAuthTag|KeyLastFour|TlsInsecure|ManageAllNetworks|ManagedNetworkIds)\b|\bfilterPlugin(Id|Version|Source|Settings|SecretCiphertext|SecretIv|SecretAuthTag)\b|\.contentFilterTier\b/;

/** Readers left from before provider settings, and the writers the compatibility trigger copies. Only shrinks. */
const LEGACY_READERS = new Set([
  "src/app/(app)/checkup/page.tsx",
  "src/lib/settings-copy.ts",
  "src/server/checkup-run.ts",
  "src/server/checkup.ts",
  // Writes the plugin columns, which the trigger copies; reads come from provider settings.
  "src/server/content-filtering-settings.ts",
  "src/server/dev-seed.ts",
  "src/server/devices.ts",
  "src/server/filters/catalog.ts",
  "src/server/filters/plugins/unifi/plugin.ts",
  "src/server/filters/registry.ts",
  "src/server/gateway-health.ts",
  "src/server/groups.ts",
  "src/server/household-export.ts",
  "src/server/leftover-policies.ts",
  "src/server/network-rules.ts",
  "src/server/plugins/settings.ts",
  "src/server/reconciliation.ts",
  "src/server/rule-lifts.ts",
  "src/server/rules.ts",
  "src/server/setup-entry.ts",
  "src/server/unifi-settings.ts",
  // connectionIdentity only; the client and its key come from provider settings.
  "src/server/unifi/connection.ts",
  "src/server/upstream/discovery.ts",
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [relative(ROOT, path)] : [];
  });
}

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("provider settings fence (issue 606 part B)", () => {
  it("no file outside the shrinking list names the old Household columns", () => {
    const readers = sources(join(ROOT, "src")).filter((path) => LEGACY_COLUMNS.test(read(path)));
    expect(readers.filter((path) => !LEGACY_READERS.has(path))).toEqual([]);
  });

  it("the list holds no file that no longer names them", () => {
    expect([...LEGACY_READERS].filter((path) => !LEGACY_COLUMNS.test(read(path)))).toEqual([]);
  });

  it("the UniFi client reads its key and connection from provider settings", () => {
    const source = read("src/server/unifi/connection.ts");
    expect(source).toMatch(/unifiConnectionSettings\(/);
    expect(source).not.toMatch(/unifiKey|unifiTlsInsecure|unifiConsoleId \?\? undefined|unifiBaseUrl \?\? undefined/);
  });

  it("content filtering settings and the tier override read provider settings", () => {
    const settings = read("src/server/content-filtering-settings.ts");
    expect(settings).toMatch(/contentFilteringSettings\(\)/);
    expect(settings).not.toMatch(/\bunifiSiteId\b/);
    const tier = read("src/server/unifi/content-filter-tier.ts");
    expect(tier).toMatch(/contentFilteringSettings\(\)/);
    expect(tier).not.toMatch(/override: ContentFilterTier/);
  });
});
