import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";
export type { Locator, Page } from "@playwright/test";

/**
 * Every browser spec imports `test` from here rather than from `@playwright/test`, which
 * `tests/unit/browser-fixtures.test.ts` checks. A page keeps polling after a test's last step, so
 * an answer the test faked with `route.fetch()` can still be on its way when the test ends, and
 * would fail it with "Test ended". The page's faked answers are dropped first.
 */
export const test = base.extend({
  page: async ({ page }, provide) => {
    await provide(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },
});
