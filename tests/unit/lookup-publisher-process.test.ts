import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Next.js loads `src/server/lookup.ts` once for instrumentation, which starts the publisher at boot,
 * and again for route handlers, which wake it when a route changes. Both must reach the same
 * publisher, or a new Remote access address waits for the hourly pass before phones can look it up.
 */
describe("the lookup publisher", () => {
  afterEach(async () => {
    (await import("@/server/lookup")).setLookupPublisherForTests(null);
    vi.resetModules();
  });

  it("is one per process, however many times its module is loaded", async () => {
    const boot = await import("@/server/lookup");
    vi.resetModules();
    const routes = await import("@/server/lookup");
    expect(routes).not.toBe(boot);
    expect(routes.lookupPublisher()).toBe(boot.lookupPublisher());
  });
});
