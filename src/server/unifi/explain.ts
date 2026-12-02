import { compareSemver, parseSemver } from "@/lib/semver";
import { SYNC_FAILURE } from "@/lib/sync-copy";
import { UnifiConfigError, UnifiHttpError, UnifiNetworkError, UnifiTimeoutError } from "./errors";
import { UNIFI_API_VERSION } from "./types";

/**
 * The oldest UniFi Network FamilyFi says it works with: the Network Integration API contract it is
 * built and tested against. Older releases lack parts of it (firewall policies arrived in 10.1.84),
 * so a test that fails on one is explained as an update to make. It never refuses a console that works.
 */
export const MIN_UNIFI_NETWORK_VERSION = UNIFI_API_VERSION;

/** Where the user guide helps with a connection test that failed. */
export const UNIFI_TEST_HELP = {
  label: "Help with connecting your gateway",
  url: "https://github.com/nickberardi/familyfi/wiki/Troubleshooting-and-FAQ#the-gateway-connection-test-fails",
};

export type UnifiSiteChoice = { id: string; name: string };

/** A connection test that failed, said for a parent. `sites` is set when they must choose a site. */
export class UnifiProbeError extends UnifiConfigError {
  readonly sites?: UnifiSiteChoice[];

  constructor(message: string, sites?: UnifiSiteChoice[]) {
    super(message);
    this.name = "UnifiProbeError";
    if (sites) this.sites = sites;
  }
}

/** What the test was talking to: a gateway's address on the home network, or the console through UniFi's cloud. */
export type ProbeTarget = { host: string } | { cloud: true };

const KEY_REJECTED = new Set([401, 403]);
const UNREACHABLE = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "EHOSTDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);
/** For a sync, only codes that say the connection was never made: a reset mid-request is not "can't reach". */
const NEVER_CONNECTED = new Set([...UNREACHABLE].filter((code) => code !== "ECONNRESET" && code !== "UND_ERR_SOCKET"));
const UNTRUSTED_CERTIFICATE = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_HAS_EXPIRED",
]);

<<<<<<< HEAD
/** UniFi's cloud answers 403 "host not found" for a console ID it doesn't know, which is not the key's fault. */
function consoleNotFound(error: UnifiHttpError): boolean {
  return error.status === 403 && /host not found/i.test(error.body);
}

=======
>>>>>>> f918fc887f8d414290eb3a1cbc5343950f2902d3
/** The system error codes along an error's causes, outermost first. */
function causeCodes(error: unknown): string[] {
  const codes: string[] = [];
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 6; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}

/** True when the console reported a version older than FamilyFi needs; false when it is new enough or unknown. */
export function olderThanSupported(version: string | undefined): boolean {
  const found = version ? parseSemver(version) : null;
  const minimum = parseSemver(MIN_UNIFI_NETWORK_VERSION);
  return Boolean(found && minimum && compareSemver(found, minimum) < 0);
}

function unreachable(target: ProbeTarget): string {
  return "host" in target
    ? `FamilyFi can’t reach a gateway at ${target.host}. Check the address, and that the computer running FamilyFi is on your home network.`
    : "FamilyFi can’t reach your console through UniFi’s cloud. Check the console ID, and that the console and the computer running FamilyFi are online.";
}

/**
 * Says why a connection test failed, in the words a parent can act on. `version` is what the console
 * reported before the failure, when it got that far: it explains a failure, and never causes one.
 * A message FamilyFi already wrote for a person (`UnifiConfigError`) passes through.
 */
export function explainUnifiFailure(error: unknown, target: ProbeTarget, version?: string): UnifiConfigError {
  if (error instanceof UnifiConfigError) return error;
  if (error instanceof UnifiHttpError) {
<<<<<<< HEAD
    if ("cloud" in target && consoleNotFound(error)) {
      return new UnifiProbeError("UniFi’s cloud can’t find a console with that ID for this API key. Check the console ID.");
    }
=======
>>>>>>> f918fc887f8d414290eb3a1cbc5343950f2902d3
    if (KEY_REJECTED.has(error.status)) {
      return new UnifiProbeError(
        "UniFi didn’t accept that API key. Check that you copied all of it, or create a new one in UniFi Network under Settings › Control Plane › Integrations.",
      );
    }
    if (olderThanSupported(version)) {
      return new UnifiProbeError(
        `Your gateway runs UniFi Network ${version}. FamilyFi needs UniFi Network ${MIN_UNIFI_NETWORK_VERSION} or later. Update UniFi Network, then test again.`,
      );
    }
    if (error.status === 404 && version === undefined && "host" in target) {
      return new UnifiProbeError(
        `The device at ${target.host} isn’t answering as a UniFi gateway. Check the address, and that it runs UniFi Network ${MIN_UNIFI_NETWORK_VERSION} or later.`,
      );
    }
    return new UnifiProbeError("UniFi Network couldn’t finish the test. Try again in a minute.");
  }
  if (error instanceof UnifiTimeoutError) return new UnifiProbeError(unreachable(target));
  const codes = causeCodes(error);
  if (codes.some((code) => UNTRUSTED_CERTIFICATE.has(code))) {
    return new UnifiProbeError(
      "FamilyFi doesn’t trust your gateway’s certificate. Turn on Allow self-signed TLS in Settings › Gateway, then test again.",
    );
  }
  if (codes.some((code) => UNREACHABLE.has(code))) return new UnifiProbeError(unreachable(target));
  return new UnifiProbeError("FamilyFi couldn’t finish the test. Try again in a minute.");
}

export function siteChoices(sites: { id: string; name: string }[]): UnifiSiteChoice[] {
  return sites.map((site) => ({ id: site.id, name: site.name }));
}

/**
 * Says why a sync with the gateway failed, for Settings and Sync, in the words a parent can act on.
 * `cloud` is true when FamilyFi reaches the console through UniFi's cloud. Only failures whose cause
 * is clear are reworded: a key UniFi refused, an error inside UniFi (5xx), a gateway that didn't
 * answer or couldn't be reached. Any other refusal keeps UniFi's own words, status included, as do
 * FamilyFi's own messages. The raw error is logged by `syncErrorText`.
 */
export function explainSyncFailure(error: unknown, cloud = false): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (error instanceof UnifiConfigError) return raw;
  if (error instanceof UnifiHttpError) {
<<<<<<< HEAD
    if (cloud && consoleNotFound(error)) return raw;
=======
>>>>>>> f918fc887f8d414290eb3a1cbc5343950f2902d3
    if (KEY_REJECTED.has(error.status)) return SYNC_FAILURE.keyRejected;
    return error.status >= 500 && !cloud ? SYNC_FAILURE.gatewayError : raw;
  }
  if (error instanceof UnifiTimeoutError) return cloud ? SYNC_FAILURE.cloudUnreachable : SYNC_FAILURE.timedOut;
  if (error instanceof UnifiNetworkError) {
    const codes = causeCodes(error);
    if (codes.some((code) => NEVER_CONNECTED.has(code))) return cloud ? SYNC_FAILURE.cloudUnreachable : SYNC_FAILURE.unreachable;
    if (!cloud && codes.some((code) => UNTRUSTED_CERTIFICATE.has(code))) return SYNC_FAILURE.untrustedCertificate;
  }
  return raw;
}

/** `explainSyncFailure`, logging the raw error when the words differ, so the server log keeps the detail. */
export function syncErrorText(error: unknown, cloud = false): string {
  const text = explainSyncFailure(error, cloud);
  const raw = error instanceof Error ? error.message : String(error);
  if (text !== raw) console.warn("UniFi sync step failed:", error);
  return text;
}
