/**
 * Whether the gateway shows CyberSecure (#571 Stage 5): read from the older Network API's device
 * list, by its threat signatures (`ETPRO`), since every console lists CyberSecure's categories.
 */
import { describe, expect, it } from "vitest";
import { HttpUnifiClient, cyberSecureSignatures } from "@/server/unifi/client";

const SITES = { data: [{ id: "s1", name: "Home", internalReference: "default" }], count: 1, totalCount: 1, offset: 0, limit: 200 };

function client(devices: () => Response) {
  const urls: string[] = [];
  const methods: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    methods.push(init?.method ?? "GET");
    if (url.includes("/v1/sites")) return Response.json(SITES);
    return devices();
  }) as typeof fetch;
  return { client: new HttpUnifiClient({ apiKey: "secret-key", baseUrl: "https://192.168.0.1/proxy/network/integration", fetchImpl }), urls, methods };
}

describe("CyberSecure detection", () => {
  it("says yes for CyberSecure's signatures, no for the free ones, and can't tell without any", () => {
    expect(cyberSecureSignatures({ data: [{ name: "switch" }, { ids_ips_signature: { signature_type: "ETPRO" } }] })).toBe(true);
    expect(cyberSecureSignatures({ data: [{ ids_ips_signature: { signature_type: "ET" } }] })).toBe(false);
    expect(cyberSecureSignatures({ data: [{ name: "gateway" }] })).toBeNull();
    expect(cyberSecureSignatures({ data: "not a list" })).toBeNull();
    expect(cyberSecureSignatures(null)).toBeNull();
  });

  it("reads the site's device list from the older API by its short name, with a GET", async () => {
    const { client: unifi, urls, methods } = client(() => Response.json({ meta: { rc: "ok" }, data: [{ ids_ips_signature: { signature_type: "ETPRO" } }] }));
    expect(await unifi.hasCyberSecure("s1")).toBe(true);
    expect(urls.at(-1)).toBe("https://192.168.0.1/proxy/network/api/s/default/stat/device");
    expect(methods.every((method) => method === "GET")).toBe(true);
  });

  it("can't tell when the device list can't be read or the site is unknown", async () => {
    expect(await client(() => new Response("Forbidden", { status: 403 })).client.hasCyberSecure("s1")).toBeNull();
    expect(await client(() => Response.json({ data: [] })).client.hasCyberSecure("no-such-site")).toBeNull();
  });
});
