import type { Page } from "@playwright/test";

/**
 * Answers this page's remote access reads as if the household had no home route. Saving an In-home
 * access address makes one, and clearing the address keeps it (phones may still reach it there), so a
 * test that runs after the In-home access test and checks only what the page offers ("nothing to pair
 * through") can't count on the household having none. It hides the route from the page alone: the
 * route is still listed by the server, so a test that reads the saved routes isn't covered.
 */
export async function withoutHomeRoute(page: Page): Promise<void> {
  await page.route("**/api/v1/connection/tunnel", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as {
      tunnel?: { homeEndpointId?: string | null };
    };
    if (body.tunnel) body.tunnel.homeEndpointId = null;
    await route.fulfill({ response, json: body });
  });
}
