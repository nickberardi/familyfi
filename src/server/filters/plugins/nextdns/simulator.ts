/**
 * A simulated NextDNS account (issue 607): the API calls the NextDNS plugin makes, answered in the
 * shapes `recorded.json` holds, and the DNS answers a device whose network points at a profile gets.
 * Nothing here reaches the real service; every id, name and address is made up.
 */

import recorded from "./recorded.json";
import { NextDnsHttpError, NextDnsNetworkError, type NextDnsApi, type NextDnsMethod } from "./api";

export type ApiProfile = {
  name: string;
  security: { threatIntelligenceFeeds: boolean };
  privacy: { blocklists: { id: string }[] };
  parentalControl: { categories: { id: string; active: boolean }[]; safeSearch: boolean; youtubeRestrictedMode: boolean };
  denylist: { id: string; active: boolean }[];
  allowlist: { id: string; active: boolean }[];
};

export type SimulatorFault = { kind: "unreachable" | "not_authorised" | "rate_limited"; method?: NextDnsMethod; after?: boolean; times: number };

export const RECORDED = recorded;

/** A blank profile, as NextDNS creates one. */
export function blankProfile(name: string): ApiProfile {
  return {
    name,
    security: { threatIntelligenceFeeds: false },
    privacy: { blocklists: [] },
    parentalControl: { categories: [], safeSearch: false, youtubeRestrictedMode: false },
    denylist: [],
    allowlist: [],
  };
}

function merge(into: Record<string, unknown>, change: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(change)) {
    // NextDNS replaces a list whole and merges an object field by field.
    if (value && typeof value === "object" && !Array.isArray(value) && into[key] && typeof into[key] === "object") merge(into[key] as Record<string, unknown>, value as Record<string, unknown>);
    else into[key] = structuredClone(value);
  }
}

export class NextDnsSimulator implements NextDnsApi {
  readonly profiles = new Map<string, ApiProfile>();
  /** Every call, for counting writes. */
  readonly calls: { method: NextDnsMethod; path: string }[] = [];
  /** The parental control categories NextDNS offers. */
  categories: string[] = [...recorded.categories];
  fault: SimulatorFault | null = null;
  private next = 0;

  constructor(
    /** Which category each test domain is in. */
    private readonly domainCategories: Record<string, string> = {},
    /** Domains the threat intelligence feeds and the recommended privacy blocklist hold. */
    private readonly listed: { threats: string[]; trackers: string[] } = { threats: [], trackers: [] },
  ) {}

  /** Adds a profile directly, as a person would in NextDNS, and returns its id. */
  add(profile: ApiProfile): string {
    this.next += 1;
    const id = `${(0xc00000 + this.next).toString(16)}`;
    this.profiles.set(id, structuredClone(profile));
    return id;
  }

  async request(method: NextDnsMethod, path: string, body?: unknown): Promise<unknown> {
    const fault = this.fault;
    const hit = fault && fault.times > 0 && (!fault.method || fault.method === method);
    if (hit && !fault.after) {
      fault.times -= 1;
      throw faultError(fault.kind, method, path);
    }
    this.calls.push({ method, path });
    const result = this.answer(method, path, body);
    if (hit && fault.after) {
      fault.times -= 1;
      throw faultError(fault.kind, method, path);
    }
    return result;
  }

  private answer(method: NextDnsMethod, path: string, body: unknown): unknown {
    if (path === "/profiles" && method === "GET") return { data: [...this.profiles].map(([id, profile]) => ({ id, fingerprint: `fp${id}${id}`, name: profile.name })) };
    if (path === "/profiles" && method === "POST") {
      const profile = blankProfile("");
      merge(profile as unknown as Record<string, unknown>, (body ?? {}) as Record<string, unknown>);
      return { data: { id: this.add(profile) } };
    }
    const match = /^\/profiles\/([0-9a-f]+)$/.exec(path);
    const profile = match ? this.profiles.get(match[1]!) : undefined;
    if (!match || !profile) throw new NextDnsHttpError(404, method, path);
    const id = match[1]!;
    if (method === "GET") return { data: { ...structuredClone(profile), setup: this.setup(id) } };
    if (method === "PATCH") {
      merge(profile as unknown as Record<string, unknown>, (body ?? {}) as Record<string, unknown>);
      return null;
    }
    if (method === "DELETE") {
      this.profiles.delete(id);
      return null;
    }
    throw new NextDnsHttpError(405, method, path);
  }

  /** The addresses a network points at to use profile `id`. */
  setup(id: string) {
    const n = Number.parseInt(id, 16) % 200;
    return { ipv4: [`192.0.2.${n + 1}`], ipv6: [`2001:db8::${id}`] };
  }

  /** Whether a lookup of `domain` through profile `id` is blocked. */
  blocks(id: string, domain: string): boolean {
    const profile = this.profiles.get(id);
    if (!profile) return false;
    const name = domain.toLowerCase();
    const under = (listed: string) => name === listed || name.endsWith(`.${listed}`);
    if (profile.allowlist.some((item) => item.active && under(item.id))) return false;
    if (profile.denylist.some((item) => item.active && under(item.id))) return true;
    const category = Object.entries(this.domainCategories).find(([listed]) => under(listed))?.[1];
    if (category && profile.parentalControl.categories.some((item) => item.active && item.id === category && this.categories.includes(category))) return true;
    if (profile.security.threatIntelligenceFeeds && this.listed.threats.some(under)) return true;
    return profile.privacy.blocklists.some((list) => list.id === "nextdns-recommended") && this.listed.trackers.some(under);
  }
}

function faultError(kind: SimulatorFault["kind"], method: NextDnsMethod, path: string): Error {
  if (kind === "not_authorised") return new NextDnsHttpError(401, method, path);
  if (kind === "rate_limited") return new NextDnsHttpError(429, method, path);
  return new NextDnsNetworkError("FamilyFi couldn't reach NextDNS.", { cause: new Error("ECONNREFUSED") });
}
