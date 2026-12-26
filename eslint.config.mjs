import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The browser and the apps load these folders, and each of these files brings every English sentence
    // (`tables.ts` every language). Code here takes `words` instead.
    files: ["src/lib/**", "src/ui/**", "src/components/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ regex: "/i18n/(english|tables)$", message: "Take `words: Words` from the caller, or `useWords()` in a component." }] }],
    },
  },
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
  ]),
]);

export default eslintConfig;
