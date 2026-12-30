import { defineConfig } from "vitest/config";
import unit from "./vitest.config";
import integration from "./vitest.integration.config";

/**
 * The tests a mutation run uses: every unit test, and the integration tests written for the
 * mutated code. The whole integration suite reaches that code too, and running it against
 * each planted bug outlasts a CI job.
 */
export default defineConfig({
  test: {
    projects: [
      { ...unit, test: { ...unit.test, name: "unit" } },
      {
        ...integration,
        test: {
          ...integration.test,
          name: "integration",
          include: ["reconcile*", "policy-ownership", "quarantine-observe", "dpi-rules", "dpi-network-rules", "filter-rules-sync", "leftover-policies"].map((name) => `tests/integration/${name}.test.ts`),
        },
      },
    ],
  },
});
