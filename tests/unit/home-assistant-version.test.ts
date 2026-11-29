import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("Home Assistant versions", () => {
  // The Marketplace installs the integration from a release tag, so the tag's manifest must already
  // name that release: it moves with package.json when a release is prepared, never after.
  it("gives the integration FamilyFi's version", () => {
    const manifest = JSON.parse(read("custom_components/familyfi/manifest.json")) as { version: string };
    const pkg = JSON.parse(read("package.json")) as { version: string };
    expect(manifest.version).toBe(pkg.version);
  });

  // The app's version names an image built only once its release is promoted, so it moves after,
  // through the Home Assistant app workflow's PR, and never past FamilyFi's own version.
  it("never offers an app newer than FamilyFi", () => {
    const app = /^version: "(\d+\.\d+\.\d+)"$/m.exec(read("home-assistant/familyfi/config.yaml"))?.[1];
    const pkg = (JSON.parse(read("package.json")) as { version: string }).version;
    expect(app).toBeDefined();
    const parts = (v: string) => v.split(".").map(Number);
    const [a, p] = [parts(app!), parts(pkg)];
    const cmp = a[0] - p[0] || a[1] - p[1] || a[2] - p[2];
    expect(cmp).toBeLessThanOrEqual(0);
  });
});
