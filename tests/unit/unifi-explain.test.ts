import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { messageText } from "@/i18n/message";
import { UnifiConfigError, UnifiHttpError, UnifiNetworkError, UnifiTimeoutError } from "@/server/unifi/errors";
import { explainSyncFailure, explainUnifiFailure, MIN_UNIFI_NETWORK_VERSION, olderThanSupported, UnifiProbeError } from "@/server/unifi/explain";
import { UNIFI_API_VERSION } from "@/server/unifi/types";

/** What a failed sync says in English. */
const syncFailure = (...args: Parameters<typeof explainSyncFailure>) => messageText(explainSyncFailure(...args), ENGLISH);

const home = { host: "192.168.1.1" };

/** A failed fetch as the UniFi client rethrows it: its message, then fetch's TypeError, then the system error. */
function fetchFailure(code: string): Error {
  const system = Object.assign(new Error(`connect ${code}`), { code });
  const fetchError = new TypeError("fetch failed", { cause: system });
  return new Error(`UniFi GET /v1/info failed: fetch failed (${String(system)})`, { cause: fetchError });
}

describe("explainUnifiFailure", () => {
  it("says a key UniFi refused is the key, never the raw request", () => {
    for (const status of [401, 403]) {
      const explained = explainUnifiFailure(new UnifiHttpError(status, "GET", "/v1/sites", "Unauthorized"), home);
      expect(explained).toBeInstanceOf(UnifiProbeError);
      expect(explained.message).toMatch(/^UniFi didn’t accept that API key\./);
      expect(explained.message).not.toMatch(/\/v1|HTTP/);
    }
  });

  it("says a console ID UniFi's cloud doesn't know is the ID, not the key", () => {
    // What api.ui.com answers for an unknown console ID (checked 2026-12-02).
    const unknown = new UnifiHttpError(403, "GET", "/v1/info", '{"code":"forbidden","httpStatusCode":403,"message":"forbidden: host not found"}');
    expect(explainUnifiFailure(unknown, { cloud: true }).message).toBe("UniFi’s cloud can’t find a console with that ID for this API key. Check the console ID.");
    expect(syncFailure(unknown, true)).toBe(unknown.message);
    expect(explainUnifiFailure(new UnifiHttpError(403, "GET", "/v1/info", "forbidden"), { cloud: true }).message).toMatch(/^UniFi didn’t accept that API key\./);
  });

  it("names the address it couldn’t reach, or UniFi’s cloud", () => {
    for (const code of ["ECONNREFUSED", "EHOSTUNREACH", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"]) {
      expect(explainUnifiFailure(fetchFailure(code), home).message).toMatch(/^FamilyFi can’t reach a gateway at 192\.168\.1\.1\./);
    }
    expect(explainUnifiFailure(new UnifiTimeoutError("GET", "/v1/info"), home).message).toMatch(/can’t reach a gateway at 192\.168\.1\.1/);
    expect(explainUnifiFailure(fetchFailure("ECONNREFUSED"), { cloud: true }).message).toMatch(/through UniFi’s cloud/);
  });

  it("says when the gateway's certificate isn’t trusted", () => {
    expect(explainUnifiFailure(fetchFailure("DEPTH_ZERO_SELF_SIGNED_CERT"), home).message).toMatch(/Allow self-signed TLS/);
  });

  it("explains a failure on an older UniFi Network as an update, and only a failure", () => {
    const missing = new UnifiHttpError(404, "GET", "/v1/sites/s/firewall/policies", "");
    const explained = explainUnifiFailure(missing, home, "10.0.162");
    expect(explained.message).toBe(
      `Your gateway runs UniFi Network 10.0.162. FamilyFi needs UniFi Network ${MIN_UNIFI_NETWORK_VERSION} or later. Update UniFi Network, then test again.`,
    );
    // A new enough console that fails is not told to update.
    expect(explainUnifiFailure(missing, home, "10.6.106").message).not.toMatch(/Update UniFi Network/);
  });

  it("says when something else answers at the address", () => {
    expect(explainUnifiFailure(new UnifiHttpError(404, "GET", "/v1/info", ""), home).message).toMatch(
      /^The device at 192\.168\.1\.1 isn’t answering as a UniFi gateway\./,
    );
  });

  it("keeps any other UniFi error short", () => {
    expect(explainUnifiFailure(new UnifiHttpError(500, "GET", "/v1/sites", "boom"), home, "10.6.106").message).toBe(
      "UniFi Network couldn’t finish the test. Try again in a minute.",
    );
    expect(explainUnifiFailure(new Error("odd"), home).message).toBe("FamilyFi couldn’t finish the test. Try again in a minute.");
  });

  it("passes a message FamilyFi already wrote for a person through", () => {
    const mine = new UnifiConfigError("Save a UniFi API key first.");
    expect(explainUnifiFailure(mine, home)).toBe(mine);
  });
});

describe("olderThanSupported", () => {
  it("compares versions by number, and treats one it can’t read as new enough", () => {
    expect(MIN_UNIFI_NETWORK_VERSION).toBe(UNIFI_API_VERSION);
    expect(olderThanSupported("9.5.21")).toBe(true);
    expect(olderThanSupported("10.4.9")).toBe(true);
    expect(olderThanSupported("10.4.57")).toBe(false);
    expect(olderThanSupported("10.10.1")).toBe(false);
    expect(olderThanSupported("not a version")).toBe(false);
    expect(olderThanSupported(undefined)).toBe(false);
  });
});

describe("explainSyncFailure", () => {
  function networkFailure(code: string) {
    const system = Object.assign(new Error(`connect ${code}`), { code });
    return new UnifiNetworkError("UniFi GET /v1/sites failed: fetch failed", { cause: new TypeError("fetch failed", { cause: system }) });
  }

  it("says what a parent can do about UniFi's own failures, never the raw request", () => {
    expect(syncFailure(new UnifiHttpError(401, "GET", "/v1/sites", ""))).toMatch(/^UniFi stopped accepting FamilyFi’s API key\./);
    expect(syncFailure(networkFailure("EHOSTUNREACH"))).toMatch(/^FamilyFi can’t reach your gateway\./);
    expect(syncFailure(new UnifiTimeoutError("GET", "/v1/sites"))).toBe(ENGLISH.t("errors.gatewayTimedOut"));
    expect(syncFailure(networkFailure("SELF_SIGNED_CERT_IN_CHAIN"))).toMatch(/Allow self-signed TLS/);
    const other = syncFailure(new UnifiHttpError(500, "PUT", "/v1/sites/s/firewall/policies/p", "boom"));
    expect(other).toBe(ENGLISH.t("errors.gatewayProblem"));
  });

  it("keeps the raw words for a connection failure whose cause it can't name", () => {
    for (const code of ["EPROTO", "ERR_SSL_WRONG_VERSION_NUMBER", "CERT_NOT_YET_VALID", "ERR_INVALID_URL", "ECONNRESET", "UND_ERR_SOCKET"]) {
      const failure = networkFailure(code);
      expect(syncFailure(failure)).toBe(failure.message);
      expect(syncFailure(failure, true)).toBe(failure.message);
    }
  });

  it("keeps UniFi's own words for a refusal whose cause it can't name", () => {
    for (const status of [400, 404, 409]) {
      const refused = new UnifiHttpError(status, "POST", "/v1/sites/s/firewall/policies", "bad");
      expect(syncFailure(refused)).toBe(refused.message);
      expect(syncFailure(refused)).toMatch(new RegExp(`HTTP ${status}`));
    }
  });

  it("words a console reached through UniFi's cloud for the cloud, never the home network or its certificate", () => {
    for (const error of [networkFailure("EHOSTUNREACH"), new UnifiTimeoutError("GET", "/v1/sites")]) {
      expect(syncFailure(error, true)).toBe(ENGLISH.t("errors.gatewayCloudUnreachable"));
    }
    const certificate = networkFailure("SELF_SIGNED_CERT_IN_CHAIN");
    expect(syncFailure(certificate, true)).toBe(certificate.message);
    expect(syncFailure(new UnifiHttpError(401, "GET", "/v1/sites", ""), true)).toBe(ENGLISH.t("errors.gatewayKeyRejected"));
    const connector = new UnifiHttpError(502, "GET", "/v1/sites", "console offline");
    expect(syncFailure(connector, true)).toBe(connector.message);
  });

  it("keeps FamilyFi's own messages as they are", () => {
    expect(syncFailure(new UnifiConfigError("No External/WAN zone."))).toBe("No External/WAN zone.");
    expect(syncFailure(new Error("Another sync took over."))).toBe("Another sync took over.");
  });
});
