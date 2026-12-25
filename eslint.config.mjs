import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "designs/**",
    "playwright-report/**",
    "test-results/**",
    "coverage/**",
    "reports/**",
    ".stryker-tmp/**",
    "prisma/migrations/**",
    // Expo native modules for the apps, which lint and typecheck them (familyfi has no Expo).
    "native/**",
    // design-sync scratch: staged scripts, build output and machine state (all gitignored).
    ".ds-sync/**",
    "ds-bundle/**",
    ".design-sync/.cache/**",
  ]),
]);

export default eslintConfig;
