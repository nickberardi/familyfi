import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setCloudflareAccessKeysFetchForTests, verifyCloudflareAccessJwt } from "@/server/cloudflare-access-jwt";

const TEAM = "household.cloudflareaccess.com";
const AUD = "c".repeat(64);
const EXPECTED = { teamDomain: TEAM, aud: AUD };
const NOW = Date.UTC(2026, 10, 29, 12);
const first = generateKeyPairSync("rsa", { modulusLength: 2048 });
const second = generateKeyPairSync("rsa", { modulusLength: 2048 });

function jwk(key: KeyObject, kid: string) {
  return { ...key.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
}

function sign(claims: Record<string, unknown> = {}, options: { kid?: string; key?: KeyObject; header?: Record<string, unknown> } = {}) {
  const seconds = Math.floor(NOW / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = encode({ alg: "RS256", kid: options.kid ?? "one", ...options.header });
  const body = encode({ iss: `https://${TEAM}`, aud: [AUD], sub: "person-1", email: "parent@example.com", iat: seconds, nbf: seconds, exp: seconds + 4 * 3600, ...claims });
  const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(options.key ?? first.privateKey).toString("base64url");
  return `${head}.${body}.${signature}`;
}

describe("Cloudflare Access JWTs", () => {
  let served: object[];
  let fetches: string[];
  beforeEach(() => {
    served = [jwk(first.publicKey, "one")];
    fetches = [];
    setCloudflareAccessKeysFetchForTests(async (url) => {
      fetches.push(url);
      return Response.json({ keys: served, public_cert: { kid: "one", cert: "ignored" } });
    });
  });
  afterEach(() => setCloudflareAccessKeysFetchForTests(null));

  it("accepts a token signed by the team for the application, naming who signed in", async () => {
    expect(await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW)).toEqual({ ok: true, identity: { teamDomain: TEAM, subject: "person-1", email: "parent@example.com" } });
    expect(fetches).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
    // A single audience string is read the same as a list.
    expect((await verifyCloudflareAccessJwt(sign({ aud: AUD }), EXPECTED, NOW)).ok).toBe(true);
  });

  it.each([
    ["no token", undefined],
    ["a malformed token", "a.b"],
    ["another team", sign({ iss: "https://other.cloudflareaccess.com" })],
    ["another application", sign({ aud: ["d".repeat(64)] })],
    ["an expired token", sign({ exp: Math.floor(NOW / 1000) })],
    ["a token not valid yet", sign({ nbf: Math.floor(NOW / 1000) + 120 })],
    ["a token issued in the future", sign({ iat: Math.floor(NOW / 1000) + 120 })],
    ["no expiry", sign({ exp: undefined })],
    ["a service token's (no sub)", sign({ sub: "" })],
    ["another key", sign({}, { key: second.privateKey })],
    ["HS256", sign({}, { header: { alg: "HS256" } })],
    ["alg none", sign({}, { header: { alg: "none" } })],
  ])("refuses %s", async (_name, token) => {
    expect((await verifyCloudflareAccessJwt(token, EXPECTED, NOW)).ok).toBe(false);
  });

  it("tolerates a minute of clock difference for nbf and iat", async () => {
    expect((await verifyCloudflareAccessJwt(sign({ nbf: Math.floor(NOW / 1000) + 30, iat: Math.floor(NOW / 1000) + 30 }), EXPECTED, NOW)).ok).toBe(true);
  });

  it("keeps the team's keys an hour, and fetches a new key's at most once a minute", async () => {
    expect((await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW)).ok).toBe(true);
    expect((await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW + 30 * 60_000)).ok).toBe(true);
    expect(fetches).toHaveLength(1);

    // Cloudflare rotates in a new key: a token signed with it fetches the keys again.
    served = [jwk(first.publicKey, "one"), jwk(second.publicKey, "two")];
    expect((await verifyCloudflareAccessJwt(sign({}, { kid: "two", key: second.privateKey }), EXPECTED, NOW + 30 * 60_000)).ok).toBe(true);
    expect(fetches).toHaveLength(2);

    // An unknown key within the minute does not fetch again.
    expect((await verifyCloudflareAccessJwt(sign({}, { kid: "three" }), EXPECTED, NOW + 30 * 60_000 + 10_000)).ok).toBe(false);
    expect(fetches).toHaveLength(2);

    // After an hour the keys are fetched afresh.
    expect((await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW + 2 * 3600_000)).ok).toBe(true);
    expect(fetches).toHaveLength(3);
  });

  it("answers calls that arrive while the keys are being fetched from that one fetch", async () => {
    const results = await Promise.all([verifyCloudflareAccessJwt(sign(), EXPECTED, NOW), verifyCloudflareAccessJwt(sign(), EXPECTED, NOW), verifyCloudflareAccessJwt(sign(), EXPECTED, NOW + 1)]);
    expect(results.map((result) => result.ok)).toEqual([true, true, true]);
    expect(fetches).toHaveLength(1);

    // So do calls signed with a key just rotated in.
    served = [jwk(first.publicKey, "one"), jwk(second.publicKey, "two")];
    const rotated = sign({}, { kid: "two", key: second.privateKey });
    const later = NOW + 30 * 60_000;
    const again = await Promise.all([verifyCloudflareAccessJwt(rotated, EXPECTED, later), verifyCloudflareAccessJwt(rotated, EXPECTED, later)]);
    expect(again.map((result) => result.ok)).toEqual([true, true]);
    expect(fetches).toHaveLength(2);
  });

  it("refuses when the team's keys cannot be fetched, saying so, and asks again at most once a minute", async () => {
    let tries = 0;
    setCloudflareAccessKeysFetchForTests(async () => {
      tries += 1;
      return new Response("down", { status: 503 });
    });
    expect(await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW)).toEqual({ ok: false, reason: expect.stringContaining("could not read the team's keys") });
    expect((await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW + 10_000)).ok).toBe(false);
    expect(tries).toBe(1);
    expect((await verifyCloudflareAccessJwt(sign(), EXPECTED, NOW + 61_000)).ok).toBe(false);
    expect(tries).toBe(2);
  });
});
