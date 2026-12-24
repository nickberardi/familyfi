import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "@playwright/test";

/**
 * Playwright's launch options for a Chromium that another job on the machine can't disturb
 * (`quiet-chromium.py` says how). Only Linux: elsewhere Playwright launches its own as usual.
 */
export function quietChromium(): { executablePath?: string } {
  if (process.platform !== "linux") return {};
  // Read from the environment by the launcher, since Playwright's workers inherit it.
  process.env.QUIET_CHROMIUM_HEADED = chromium.executablePath();
  process.env.QUIET_CHROMIUM_HEADLESS = headlessShell();
  return { executablePath: path.resolve(__dirname, "quiet-chromium.py") };
}

/** Playwright runs headless tests in a separate, smaller Chromium that `executablePath()` doesn't name. */
function headlessShell(): string {
  const test = createRequire(require.resolve("@playwright/test"));
  const core = createRequire(test.resolve("playwright/package.json"))("playwright-core/lib/coreBundle") as {
    registry?: { registry?: { findExecutable(name: string): { executablePath(): string } | undefined } };
  };
  const shell = core.registry?.registry?.findExecutable("chromium-headless-shell")?.executablePath();
  if (!shell) throw new Error("Playwright moved its browser registry; update tests/browser/quiet-chromium.ts to find its headless Chromium.");
  return shell;
}
