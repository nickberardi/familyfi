/**
 * Runs the conformance cases every content filtering plugin must pass against the Mock, once with
 * everything it offers and once as a service that can only filter the whole household. The cases
 * live in `src/server/content-filter/conformance-cases.ts`.
 */

import { describe, expect, it } from "vitest";
import {
  CONTENT_FILTER_CONFORMANCE,
  type ConformanceFixture,
} from "@/server/content-filter/conformance-cases";
import { MOCK_FULL_OFFER, MockContentFilterPlugin } from "@/server/content-filter/mock";
import type { ContentFilterOffer, FilterProblem } from "@/server/content-filter/plugin";

function makeFixture(offer: ContentFilterOffer): ConformanceFixture {
  const refused = new Map<string, FilterProblem>();
  const plugin = new MockContentFilterPlugin({
    offer,
    refuse: (filter) => {
      const problem = refused.get(filter.key);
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

const subjects: [string, ContentFilterOffer][] = [
  ["Mock, full offer", MOCK_FULL_OFFER],
  ["Mock, whole household", { ...MOCK_FULL_OFFER, targets: { devices: false, networks: false } }],
];

describe.each(subjects)("content filter conformance: %s", (_name, offer) => {
  for (const conformanceCase of CONTENT_FILTER_CONFORMANCE) {
    it(conformanceCase.name, (ctx) => {
      if (!conformanceCase.applies(offer)) return ctx.skip();
      return conformanceCase.run(makeFixture(offer));
    });
  }
});

it("every case runs against at least one subject", () => {
  const skippedEverywhere = CONTENT_FILTER_CONFORMANCE.filter(
    (conformanceCase) => !subjects.some(([, offer]) => conformanceCase.applies(offer)),
  ).map((conformanceCase) => conformanceCase.name);
  expect(skippedEverywhere).toEqual([]);
});
