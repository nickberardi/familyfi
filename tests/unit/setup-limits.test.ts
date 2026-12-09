/**
 * Declared limits (issue 618, section 4): what the household's setup can enforce, from its
 * providers' declarations, and why a rule is refused. Each refusal example in issue 618 has a case.
 */
import { describe, expect, it } from "vitest";
import { ruleRefusals, type LimitedRule } from "@/lib/rule-limits";
import { declarationOf } from "@/server/filters/adapters";
import { UNIFI_CAPABILITIES } from "@/server/filters/plugins/unifi/plugin";
import type { ContentFilteringDeclaration } from "@/server/plugins/interface";
import { householdDeclarations, setupLimits, type SetupDeclarations } from "@/server/plugins/limits";
import { UNIFI_NETWORK_BLOCKING } from "@/server/plugins/unifi/network-blocking";

const UNIFI_CONTENT = declarationOf({ ...UNIFI_CAPABILITIES, hosts: [] });
const UNIFI: SetupDeclarations = { network_blocking: UNIFI_NETWORK_BLOCKING, content_filtering: UNIFI_CONTENT };

const filter = (rule: Partial<LimitedRule> = {}): LimitedRule => ({ kind: "filter", scope: "group", picks: ["FAMILY"], sitesDeny: [], sitesAllow: [], builtIn: null, ...rule });
const countries: LimitedRule = { kind: "domain", scope: "group", builtIn: "countries" };
const internet: LimitedRule = { kind: "internet", scope: "group", builtIn: null };
const texts = (rule: LimitedRule, setup: SetupDeclarations) => ruleRefusals(rule, setupLimits(setup)).map((refusal) => refusal.text);

describe("setup limits", () => {
  it("with UniFi everywhere refuses no kind of rule; only DNS per group is out of reach", () => {
    const limits = setupLimits(UNIFI);
    expect(limits.filter((limit) => limit.refusal).map((limit) => [limit.capability, limit.subject, limit.refusal!.code])).toEqual([["network_blocking", "dns:group", "per_group_dns"]]);
    const rules: LimitedRule[] = [
      internet,
      countries,
      { kind: "internet", scope: "group", builtIn: null },
      filter({ sitesDeny: ["games.example"], sitesAllow: ["school.example"] }),
      filter({ scope: "network" }),
      filter({ picks: ["workarounds", "safe_search.search"], builtIn: "protections" }),
      { kind: "category", scope: "group", builtIn: null },
      { kind: "domain", scope: "network", builtIn: null },
      { kind: "internet", scope: "group", builtIn: "quarantine" },
    ];
    for (const rule of rules) expect(ruleRefusals(rule, limits)).toEqual([]);
  });

  it("reads a household with no plugin stored as UniFi everywhere, and an installed plugin as unknown", () => {
    const columns = { filterPluginId: null, filterPluginVersion: null, filterPluginSource: null, filterPluginSettings: null, filterPluginSecretCiphertext: null, filterPluginSecretIv: null, filterPluginSecretAuthTag: null };
    expect(householdDeclarations(columns)).toEqual(UNIFI);
    const installed = householdDeclarations({ ...columns, filterPluginId: "example.filter", filterPluginSource: "module.exports = {}" });
    expect(installed.content_filtering).toBeUndefined();
    // Nothing is refused for what FamilyFi can't read without starting the plugin.
    expect(texts(filter({ scope: "network", sitesAllow: ["school.example"], sitesDeny: ["x.example"] }), { ...UNIFI, content_filtering: undefined })).toEqual([]);
  });

  it("“Your content filter can’t tell devices apart, so this rule must cover a whole group.”", () => {
    const profiles: ContentFilteringDeclaration = { ...UNIFI_CONTENT, targets: ["group"] };
    const setup = { ...UNIFI, content_filtering: profiles };
    expect(texts(filter({ scope: "network" }), setup)).toEqual(["Your content filter can’t tell devices apart, so this rule must cover a whole group."]);
    // A rule for groups is what such a filter holds.
    expect(texts(filter(), setup)).toEqual([]);
  });

  it("“Nothing in your setup can block countries.”", () => {
    const setup = { ...UNIFI, network_blocking: { ...UNIFI_NETWORK_BLOCKING, entryKinds: ["everything", "address", "port"] as const } };
    expect(ruleRefusals(countries, setupLimits(setup))).toEqual([{ code: "not_in_setup", text: "Nothing in your setup can block countries." }]);
    // Without any network blocking at all, every connection kind is out of reach, each said once.
    expect(texts(internet, { ...UNIFI, network_blocking: null })).toEqual(["Nothing in your setup can block all internet."]);
  });

  it("never widens a group rule to the network: a filter that tells only networks apart refuses it", () => {
    const networks: ContentFilteringDeclaration = { ...UNIFI_CONTENT, targets: ["network"] };
    const setup = { ...UNIFI, content_filtering: networks };
    expect(ruleRefusals(filter(), setupLimits(setup))).toEqual([
      { code: "group_not_supported", text: "Your content filter can’t tell one group’s devices from another’s, so this rule must cover a whole network." },
    ]);
    expect(texts(filter({ scope: "network" }), setup)).toEqual([]);
  });

  it("refuses allows a filter can't hold, and the whole rule with every reason", () => {
    const blocksOnly: ContentFilteringDeclaration = { ...UNIFI_CONTENT, effects: ["block"], targets: ["network"] };
    const setup = { ...UNIFI, content_filtering: blocksOnly };
    expect(texts(filter({ sitesAllow: ["school.example"] }), setup)).toEqual([
      "Your content filter can’t tell one group’s devices from another’s, so this rule must cover a whole network.",
      "Nothing in your setup can always allow websites.",
    ]);
    // Household protections' Block workarounds is network blocking's, its other picks the filter's.
    expect(texts(filter({ picks: ["workarounds"], builtIn: "protections" }), setup)).toEqual([]);
    expect(texts(filter({ picks: ["workarounds"], builtIn: "protections" }), { ...setup, network_blocking: null })).toEqual(["Nothing in your setup can block other DNS servers."]);
  });
});
