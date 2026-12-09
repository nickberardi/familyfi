/**
 * DNS steering through declarations (issue 618, section 5; issue 620 PR11): per group only when the
 * network blocker declares per-group DNS, otherwise per network, and a group rule for a filter that
 * answers DNS is refused when it can't be steered per group. UniFi declares no per-group DNS.
 */
import { describe, expect, it, vi } from "vitest";
import { ruleRefusals, type LimitedRule } from "@/lib/rule-limits";
import { declarationOf } from "@/server/filters/adapters";
import { UNIFI_CAPABILITIES } from "@/server/filters/plugins/unifi/plugin";
import type { ContentFilteringDeclaration, Target } from "@/server/plugins/interface";
import { setupLimits, type SetupDeclarations } from "@/server/plugins/limits";
import { appliedSteering, groupDnsSteering, recordSteering, steerDns, steeredProtection, steeringFinding, steeringGranularity } from "@/server/plugins/steering";
import { UNIFI_NETWORK_BLOCKING } from "@/server/plugins/unifi/network-blocking";

const UNIFI_CONTENT = declarationOf({ ...UNIFI_CAPABILITIES, hosts: [] });
const DNS_FILTER: ContentFilteringDeclaration = { ...UNIFI_CONTENT, targets: ["group", "network"], dnsSteering: "can_be_steered" };
const UNIFI: SetupDeclarations = { network_blocking: UNIFI_NETWORK_BLOCKING, content_filtering: UNIFI_CONTENT };
const UNIFI_DNS: SetupDeclarations = { network_blocking: UNIFI_NETWORK_BLOCKING, content_filtering: DNS_FILTER };
const PER_GROUP: SetupDeclarations = { network_blocking: { ...UNIFI_NETWORK_BLOCKING, perGroupDns: true }, content_filtering: DNS_FILTER };
const NO_STEER: SetupDeclarations = { network_blocking: { ...UNIFI_NETWORK_BLOCKING, dnsSteering: "none" }, content_filtering: DNS_FILTER };

const filter = (scope: string): LimitedRule => ({ kind: "filter", scope, picks: ["FAMILY"], sitesDeny: [], sitesAllow: [], builtIn: null });
const codes = (rule: LimitedRule, setup: SetupDeclarations) => ruleRefusals(rule, setupLimits(setup)).map((refusal) => refusal.code);

describe("DNS steering", () => {
  it("UniFi declares no per-group DNS (issue 620, U1)", () => {
    expect(UNIFI_NETWORK_BLOCKING.perGroupDns).toBe(false);
    expect(steeringGranularity(UNIFI)).toBe("none");
    expect(steeringGranularity(UNIFI_DNS)).toBe("network");
    expect(steeringGranularity(PER_GROUP)).toBe("group");
    expect(steeringGranularity(NO_STEER)).toBe("none");
  });

  it("refuses a group rule for a DNS filter without per-group DNS, never widening it to the network", () => {
    expect(codes(filter("group"), UNIFI)).toEqual([]);
    expect(codes(filter("group"), UNIFI_DNS)).toEqual(["per_group_dns"]);
    expect(codes(filter("network"), UNIFI_DNS)).toEqual([]);
    expect(codes(filter("group"), PER_GROUP)).toEqual([]);
    // Nothing is refused for a setup FamilyFi can't read.
    expect(codes(filter("group"), { network_blocking: undefined, content_filtering: DNS_FILTER })).toEqual([]);
  });

  const NONE = { groups: new Set<string>(), allNetworks: false };
  const NETWORKS = { groups: new Set<string>(), allNetworks: true };

  it("reads a group's steering, a group's own DoH as manual, and leaves an unsteered group unknown", () => {
    expect(groupDnsSteering(UNIFI, { id: "g1", dohOverrideUrl: null })).toBeUndefined();
    // Steered only once a pass applied it (issue 620, PR16), never because the setup could.
    expect(groupDnsSteering(UNIFI_DNS, { id: "g1", dohOverrideUrl: null }, NONE)).toBe("unknown");
    expect(groupDnsSteering(UNIFI_DNS, { id: "g1", dohOverrideUrl: null }, NETWORKS)).toBe("steered");
    expect(groupDnsSteering(PER_GROUP, { id: "g1", dohOverrideUrl: null }, NETWORKS)).toBe("unknown");
    expect(groupDnsSteering(PER_GROUP, { id: "g1", dohOverrideUrl: null }, { groups: new Set(["g1"]), allNetworks: false })).toBe("steered");
    expect(groupDnsSteering(NO_STEER, { id: "g1", dohOverrideUrl: "https://dns.example/dns-query" })).toBe("manual");
    expect(groupDnsSteering(NO_STEER, { id: "g1", dohOverrideUrl: null }, NETWORKS)).toBe("unknown");
    expect(steeredProtection("observed", "unknown")).toBe("unknown");
    expect(steeredProtection("observed", undefined)).toBe("observed");
  });

  it("tells the admin what to set only when nothing steers a group", () => {
    const kids = { id: "g1", name: "Kids", dohOverrideUrl: null };
    expect(steeringFinding(UNIFI, [kids])).toBeNull();
    expect(steeringFinding(NO_STEER, [{ ...kids, dohOverrideUrl: "https://dns.example/dns-query" }])).toBeNull();
    expect(steeringFinding(NO_STEER, [kids])).toMatchObject({ code: "dns_not_steered", details: { groups: ["Kids"] } });
    // UniFi could steer per network, but until a pass has, Checkup still says so.
    expect(steeringFinding(UNIFI_DNS, [kids], NONE)).toMatchObject({ code: "dns_not_steered" });
    expect(steeringFinding(UNIFI_DNS, [kids], NETWORKS)).toBeNull();
  });

  it("records what a pass steered: every network, or each group", () => {
    const n1: Target = { kind: "network", networkId: "n1" };
    const n2: Target = { kind: "network", networkId: "n2" };
    const g1: Target = { kind: "group", group: { id: "g1", devices: [], networkIds: [] } };
    recordSteering([n1, n2], [n1]);
    expect(appliedSteering().allNetworks).toBe(false);
    recordSteering([n1, n2, g1], [n1, n2, g1]);
    expect(appliedSteering()).toEqual({ groups: new Set(["g1"]), allNetworks: true });
    recordSteering([], []);
    expect(appliedSteering()).toEqual({ groups: new Set(), allNetworks: false });
  });

  it("steers per network or per group as declared, and nothing without both sides", async () => {
    const group: Target = { kind: "group", group: { id: "g1", devices: [], networkIds: [] } };
    const network: Target = { kind: "network", networkId: "n1" };
    const endpoint = { addresses: ["192.0.2.53"] };
    const reason = { kind: "sync" } as never;
    const steer = vi.fn(async () => {});
    const dnsEndpoint = vi.fn(async () => endpoint);
    expect(await steerDns(UNIFI_DNS, { network: { steer }, content: { dnsEndpoint } }, [group, network], reason)).toEqual([network]);
    expect(steer).toHaveBeenCalledWith(network, endpoint, reason);
    expect(await steerDns(PER_GROUP, { network: { steer }, content: { dnsEndpoint } }, [group, network], reason)).toEqual([group]);
    expect(await steerDns(UNIFI, { network: { steer }, content: { dnsEndpoint } }, [group, network], reason)).toEqual([]);
    expect(await steerDns(UNIFI_DNS, { network: {}, content: { dnsEndpoint } }, [network], reason)).toEqual([]);
    // No endpoint yet: the network is left as it is, and not counted as steered.
    expect(await steerDns(UNIFI_DNS, { network: { steer }, content: { dnsEndpoint: async () => null } }, [network], reason)).toEqual([]);
  });
});
