/**
 * Mutation testing: Stryker makes small deliberate bugs in the code below, one at a time,
 * and runs the unit and integration tests against each. A mutant no test notices
 * "survives", and names a behaviour the tests never check. Scoped to the code where a
 * silent bug would change what a household's gateway enforces. Not a gate: see
 * docs/testing.md.
 *
 * The whole list takes longer than a CI job may, so CI runs it one part per job:
 * MUTATION_PART names the part, and without it every part runs.
 */
const PARTS = {
  // The pass and the steps that read, record and clean up.
  pass: ["src/server/reconciliation.ts", "src/server/reconcile/!(internet-policies|rule-policies|filter-rules).ts"],
  // The steps that write policies.
  policies: ["src/server/reconcile/{internet-policies,rule-policies,filter-rules}.ts"],
  // What the policies should be.
  plan: ["src/server/unifi/{plan,plan-rules}.ts"],
  // Whose the policies are, who they skip, and when they apply.
  ownership: ["src/server/unifi/{owned-policies,policy-ownership}.ts", "src/server/quarantine.ts", "src/lib/schedule.ts"],
};
const part = process.env.MUTATION_PART;
if (part && !PARTS[part]) throw new Error(`MUTATION_PART is ${part}; it can be ${Object.keys(PARTS).join(", ")}`);

const config = {
  testRunner: "vitest",
  // pnpm keeps packages apart, so Stryker cannot discover the runner by scanning.
  plugins: ["@stryker-mutator/vitest-runner"],
  vitest: { configFile: "tests/vitest.mutation.config.ts" },
  mutate: part ? PARTS[part] : Object.values(PARTS).flat(),
  coverageAnalysis: "perTest",
  // The first run takes every test at once; a busy runner has passed the default five minutes.
  dryRunTimeoutMinutes: 30,
  // The integration tests share one database, so mutants run one at a time.
  concurrency: 1,
  reporters: ["clear-text", "progress", "html", "json"],
  htmlReporter: { fileName: "reports/mutation/index.html" },
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  thresholds: { high: 80, low: 60, break: null },
  tempDirName: ".stryker-tmp",
  // .claude/skills is a symlink to .agents/skills, which Stryker 10.1 cannot copy into its sandbox.
  ignorePatterns: [".next", "coverage", "reports", "test-results", "designs", ".stryker-tmp", ".claude/skills"],
};

export default config;
