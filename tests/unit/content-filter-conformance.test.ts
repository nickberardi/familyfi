/**
 * Runs the conformance cases every content filtering plugin must pass against the Mock, once with
 * everything it offers and once as a service with two switches that keeps only weekly schedules.
 * The cases live in `src/server/plugins/filter/conformance-cases.ts`.
 */

import { describe, expect, it } from "vitest";
import { CONTENT_FILTER_CONFORMANCE, type ConformanceFixture } from "@/server/plugins/filter/conformance-cases";
import { MOCK_FULL_OFFER, MockFilterPlugin } from "@/server/plugins/filter/mock";
import type { FilterPluginOffer, RulePolicyProblem } from "@/server/plugins/filter/plugin";

function makeFixture(offer: FilterPluginOffer): ConformanceFixture {
  const refused = new Map<string, RulePolicyProblem>();
  const plugin = new MockFilterPlugin({
    offer,
    refuse: (rule) => {
      const problem = refused.get(rule.key);
      return problem ? [problem] : [];
    },
  });
  return {
    plugin,
    writes: () => plugin.writes(),
    addForeign: async () => {
      const foreign = plugin.addForeign();
      return { stillThere: async () => foreign.stillThere() };
    },
    deleteOutside: async (key) => plugin.deleteOutside(key),
    failNextWrite: () => plugin.failNextWrite(),
    refuse: (key, problem) => refused.set(key, problem),
    effective: async (device) => plugin.effective(device),
  };
}

const subjects: [string, FilterPluginOffer][] = [
  ["Mock, full offer", MOCK_FULL_OFFER],
  [
    "Mock, two switches and weekly schedules",
    { ...MOCK_FULL_OFFER, items: MOCK_FULL_OFFER.items.filter((item) => item.type === "switch"), schedules: ["weekly"] },
  ],
];

describe.each(subjects)("content filter conformance: %s", (_name, offer) => {
  // A case that doesn't apply to this offer isn't registered: the runner counts a skip as a failure.
  for (const conformanceCase of CONTENT_FILTER_CONFORMANCE.filter((each) => each.applies(offer))) {
    it(conformanceCase.name, () => conformanceCase.run(makeFixture(offer)));
  }
});

it("every case runs against at least one subject", () => {
  const skippedEverywhere = CONTENT_FILTER_CONFORMANCE.filter(
    (conformanceCase) => !subjects.some(([, offer]) => conformanceCase.applies(offer)),
  ).map((conformanceCase) => conformanceCase.name);
  expect(skippedEverywhere).toEqual([]);
});
