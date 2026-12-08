/**
 * AGENTS.md: FamilyFi does not create UniFi Object Manager groups, and writes nothing on
 * the console but its own firewall and content-filter policies. This calls every public
 * method of the real client and checks each write it makes against an explicit allow-list
 * of routes, so a new method that writes anywhere else fails here before it reaches a gateway.
 */

import { describe, expect, it } from "vitest";
import { HttpUnifiClient, signatureTypeOf } from "@/server/unifi/client";

const BASE = "https://10.0.0.1/proxy/network/integration";
const SITE = "11111111-1111-4111-8111-111111111111";
const INTEGRATION = "/proxy/network/integration";
const CONTENT = "/proxy/network/v2/api/site/default/content-filtering";

/** Every write the client may make: method and full path. Nothing else is allowed. */
const ALLOWED_WRITES = [
  { method: "POST", path: `${INTEGRATION}/v1/sites/${SITE}/firewall/policies` },
  { method: "PUT", path: `${INTEGRATION}/v1/sites/${SITE}/firewall/policies/policy-id` },
  { method: "DELETE", path: `${INTEGRATION}/v1/sites/${SITE}/firewall/policies/policy-id` },
  { method: "POST", path: `${CONTENT}/create` },
  { method: "PUT", path: `${CONTENT}/policy-id` },
  { method: "DELETE", path: `${CONTENT}/policy-id` },
];

describe("UniFi client write surface", () => {
  it("writes only firewall and content-filter policies, and never touches Object Manager groups", async () => {
    const requests: { method: string; path: string }[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({ method: init?.method ?? "GET", path: url.pathname });
      const sites = [{ id: SITE, internalReference: "default", name: "Site" }];
      const body = { data: url.pathname.endsWith("/v1/sites") ? sites : [], count: 0, offset: 0, limit: 200, totalCount: 0, id: "x", enabled: true };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const client = new HttpUnifiClient({ apiKey: "surface-test-key", baseUrl: BASE, fetchImpl });

    const methods = Object.getOwnPropertyNames(HttpUnifiClient.prototype).filter(
      (name) => name !== "constructor" && !["paginate", "request"].includes(name),
    );
    expect(methods.length).toBeGreaterThan(10);
    for (const name of methods) {
      const method = (client as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[name];
      await method.call(client, SITE, "policy-id", { name: "x" }).catch(() => undefined);
    }

    const writes = requests.filter((request) => request.method !== "GET");
    expect(writes).toEqual(expect.arrayContaining(ALLOWED_WRITES));
    expect(writes).toHaveLength(ALLOWED_WRITES.length);
    for (const write of writes) expect(ALLOWED_WRITES, `${write.method} ${write.path}`).toContainEqual(write);
    for (const request of requests) {
      expect(request.path, `${request.method} ${request.path}`).not.toMatch(/object|firewall-group|\/groups/i);
    }
  });
});

describe("gateway signature type", () => {
  it("is the first IPS signature in the older API's device list, else null", () => {
    expect(signatureTypeOf({ data: [{ name: "switch" }, { ids_ips_signature: { signature_type: "ETPRO" } }] })).toBe("ETPRO");
    expect(signatureTypeOf({ data: [{ ids_ips_signature: { signature_type: "" } }] })).toBeNull();
    expect(signatureTypeOf({ data: "nope" })).toBeNull();
  });

  it("reads it from the site's device list, and is null when that can't be read", async () => {
    const answer = (path: string) =>
      path.endsWith("/v1/sites")
        ? { data: [{ id: SITE, internalReference: "default", name: "Site" }], count: 1, offset: 0, limit: 200, totalCount: 1 }
        : { data: [{ ids_ips_signature: { signature_type: "ET" } }] };
    const ok = (async (input: string | URL | Request) => new Response(JSON.stringify(answer(new URL(String(input)).pathname)), { status: 200 })) as typeof fetch;
    expect(await new HttpUnifiClient({ apiKey: "k", baseUrl: BASE, fetchImpl: ok }).getGatewaySignatureType(SITE)).toBe("ET");
    const down = (async () => new Response("", { status: 500 })) as typeof fetch;
    expect(await new HttpUnifiClient({ apiKey: "k", baseUrl: BASE, fetchImpl: down }).getGatewaySignatureType(SITE)).toBeNull();
  });
});
