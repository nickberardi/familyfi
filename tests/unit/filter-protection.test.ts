/** Protection status from a plugin: only observed is protected, and anything FamilyFi can't look at is unknown. */

import { describe, expect, it } from "vitest";
import { observeGroups, unprotectedNames } from "@/server/filters/protection";
import { createMockPluginFixture } from "@/server/filters/plugins/mock/plugin";
import type { RuleFilterPlugin } from "@/server/filters/plugin";

describe("protection status", () => {
  it("is unknown for every group while the service isn't ok, and when observe throws", async () => {
    const fixture = createMockPluginFixture();
    const { kids, teens } = fixture.groups;
    expect(await observeGroups(fixture.plugin, [kids, teens], { kind: "not_authorised", text: "" })).toEqual(new Map([[kids.id, "unknown"], [teens.id, "unknown"]]));
    const throwing = Object.assign(Object.create(fixture.plugin) as RuleFilterPlugin, { observe: () => Promise.reject(new Error("crashed")) });
    expect(await observeGroups(throwing, [kids])).toEqual(new Map([[kids.id, "unknown"]]));
    expect(await observeGroups(fixture.plugin, [kids])).toEqual(new Map([[kids.id, "observed"]]));
  });

  it("never counts unknown as protected", () => {
    expect(unprotectedNames([{ name: "Sam", protection: "unknown" }, { name: "TV", protection: "observed" }, { name: "Cassie", protection: "not_observed" }])).toEqual(["Sam", "Cassie"]);
  });
});
