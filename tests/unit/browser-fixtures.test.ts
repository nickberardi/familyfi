/**
 * Browser specs take `test` from `tests/browser/fixtures.ts`, and on Linux run in a Chromium that
 * is never told the machine's network changed (`tests/browser/quiet-chromium.py`).
 */

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const browserDir = path.resolve(__dirname, "../browser");

describe.runIf(process.platform === "linux")("quiet-chromium.py", () => {
  const launch = (args: string[]) =>
    spawnSync(path.join(browserDir, "quiet-chromium.py"), args, {
      encoding: "utf8",
      // Two commands stand in for the browsers it becomes.
      env: { ...process.env, QUIET_CHROMIUM_HEADED: "/usr/bin/env", QUIET_CHROMIUM_HEADLESS: "/bin/echo" },
    });

  it("refuses the socket that watches the machine's network, and no other", () => {
    const probe = [
      "import socket",
      "for family, kind in ((socket.AF_NETLINK, socket.SOCK_RAW), (socket.AF_INET, socket.SOCK_STREAM), (socket.AF_UNIX, socket.SOCK_STREAM)):",
      "    try: socket.socket(family, kind).close(); print(family.name, 'opens')",
      "    except OSError as error: print(family.name, error.strerror)",
    ].join("\n");
    const run = launch(["python3", "-c", probe]);
    expect(run.stderr).toBe("");
    expect(run.stdout.trim().split("\n")).toEqual([
      "AF_NETLINK Address family not supported by protocol",
      "AF_INET opens",
      "AF_UNIX opens",
    ]);
  });

  it("becomes the headless browser when Playwright asks for one, with its arguments", () => {
    expect(launch(["--headless", "--no-sandbox"]).stdout).toBe("--headless --no-sandbox\n");
  });
});

describe("browser specs", () => {
  it("take test from ./fixtures, never straight from @playwright/test", () => {
    const specs = readdirSync(browserDir).filter((f) => f.endsWith(".spec.ts"));
    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) {
      const source = readFileSync(path.join(browserDir, spec), "utf8");
      expect(source, spec).toMatch(/import \{[^}]*\btest\b[^}]*\} from "\.\/fixtures";/);
      expect(source, spec).not.toMatch(/from "@playwright\/test"/);
    }
  });
});
