import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { ApiError } from "@/lib/api-client";
import { createCompanionRequest, type TransportRequest, type TransportResponse } from "@/lib/companion-request";
import type { ConnectionRoute } from "@/lib/types";

const ROUTE: ConnectionRoute = {
  id: "r-tunnel",
  url: "https://familyfi.example",
  kind: "own",
  transport: "cloudflare",
  trustMode: "system",
  spkiSha256: null,
  priority: 0,
  enabled: true,
  edgeAuth: "none",
  edgeTokenVersion: null,
} as ConnectionRoute;

/** A household that tags each path's body and answers 304 to the tag it last gave. */
function household() {
  const bodies = new Map<string, unknown>([["/api/v1/rules", { rules: [{ id: "r1" }] }]]);
  let version = 1;
  const sent: TransportRequest[] = [];
  const transport = async (request: TransportRequest): Promise<TransportResponse> => {
    sent.push(request);
    const path = new URL(request.url).pathname;
    const etag = `W/"${path}-${version}"`;
    if (request.method === "GET" && request.headers["If-None-Match"] === etag) return { status: 304, headers: { ETag: etag }, body: "" };
    return { status: 200, headers: { ETag: etag }, body: JSON.stringify(bodies.get(path) ?? {}) };
  };
  return {
    transport,
    sent,
    change(path: string, body: unknown) {
      bodies.set(path, body);
      version++;
    },
  };
}

describe("companion conditional reads", () => {
  it("asks with the kept tag and returns the kept body on a 304", async () => {
    const home = household();
    const request = createCompanionRequest(home.transport, { words: () => ENGLISH, routes: () => [ROUTE], edgeCredentials: () => [], cacheScope: () => "house|device|nick" });
    const first = await request<{ rules: unknown[] }>("/api/v1/rules");
    const second = await request<{ rules: unknown[] }>("/api/v1/rules");
    expect(home.sent[0]!.headers["If-None-Match"]).toBeUndefined();
    expect(home.sent[1]!.headers["If-None-Match"]).toBe('W/"/api/v1/rules-1"');
    expect(second).toBe(first);

    home.change("/api/v1/rules", { rules: [] });
    expect(await request("/api/v1/rules")).toEqual({ rules: [] });
  });

  it("drops what it kept when the account changes or the phone is no longer signed in", async () => {
    const home = household();
    let scope: string | null = "house|device|nick";
    const request = createCompanionRequest(home.transport, { words: () => ENGLISH, routes: () => [ROUTE], edgeCredentials: () => [], cacheScope: () => scope });
    await request("/api/v1/rules");
    scope = "house|device|ava";
    await request("/api/v1/rules");
    expect(home.sent[1]!.headers["If-None-Match"]).toBeUndefined();
    scope = null;
    await request("/api/v1/rules");
    await request("/api/v1/rules");
    expect(home.sent[3]!.headers["If-None-Match"]).toBeUndefined();
  });

  it("keeps nothing without a scope, and never for a write", async () => {
    const home = household();
    const unscoped = createCompanionRequest(home.transport, { words: () => ENGLISH, routes: () => [ROUTE], edgeCredentials: () => [] });
    await unscoped("/api/v1/rules");
    await unscoped("/api/v1/rules");
    expect(home.sent[1]!.headers["If-None-Match"]).toBeUndefined();

    const scoped = createCompanionRequest(home.transport, { words: () => ENGLISH, routes: () => [ROUTE], edgeCredentials: () => [], cacheScope: () => "s" });
    await scoped("/api/v1/rules", { method: "POST", body: {} });
    await scoped("/api/v1/rules", { method: "POST", body: {} });
    expect(home.sent[3]!.headers["If-None-Match"]).toBeUndefined();
  });

  it("still fails on a 304 it did not ask for", async () => {
    const transport = async (): Promise<TransportResponse> => ({ status: 304, headers: {}, body: "" });
    const request = createCompanionRequest(transport, { words: () => ENGLISH, routes: () => [ROUTE], edgeCredentials: () => [], cacheScope: () => "s" });
    await expect(request("/api/v1/rules")).rejects.toBeInstanceOf(ApiError);
  });
});
