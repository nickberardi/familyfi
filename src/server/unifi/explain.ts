import { messageText, say, type Message } from "@/i18n/message";
import { compareSemver, parseSemver } from "@/lib/semver";
import type { SyncFailureCode } from "@/lib/sync-copy";
import { errorText } from "../message-error";
import { ENGLISH } from "@/i18n/english";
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
  label: say("errors.unifiTestHelp"),
  url: "https://github.com/nickberardi/familyfi/wiki/Troubleshooting-and-FAQ#the-gateway-connection-test-fails",
};

export type UnifiSiteChoice = { id: string; name: string };

/** A connection test that failed, said for a parent. `sites` is set when they must choose a site. */
export class UnifiProbeError extends UnifiConfigError {
  readonly sites?: UnifiSiteChoice[];

  constructor(text: Message, sites?: UnifiSiteChoice[]) {
    super(text);
    this.name = "UnifiProbeError";
    if (sites) this.sites = sites;
  }
}

/** What the test was talking to: a gateway's address on the home network (null when it has none), or the console through UniFi's cloud. */
export type ProbeTarget = { host: string | null } | { cloud: true };

const KEY_REJECTED = new Set([401, 403]);
const UNREACHABLE = new Set(["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "EHOSTDOWN", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"]); // not shown: a code or name to match
/** For a sync, only codes that say the connection was never made: a reset mid-request is not "can't reach". */
const NEVER_CONNECTED = new Set([...UNREACHABLE].filter((code) => code !== "ECONNRESET" && code !== "UND_ERR_SOCKET")); // not shown: a code or name to match
const UNTRUSTED_CERTIFICATE = new Set(["DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED"]); // not shown: a code or name to match

/** UniFi's cloud answers 403 "host not found" for a console ID it doesn't know, which is not the key's fault. */
function consoleNotFound(error: UnifiHttpError): boolean {
  return error.status === 403 && /host not found/i.test(error.body);
}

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

function unreachable(target: ProbeTarget): Message {
  if ("cloud" in target) return say("errors.unifiTestCloudUnreachable");
  return target.host ? say("errors.unifiTestUnreachable", { host: target.host }) : say("errors.unifiTestUnreachableUnnamed");
}

/**
 * Says why a connection test failed, in the words a parent can act on. `version` is what the console
 * reported before the failure, when it got that far: it explains a failure, and never causes one.
 * A message FamilyFi already wrote for a person (`UnifiConfigError`) passes through.
 */
export function explainUnifiFailure(error: unknown, target: ProbeTarget, version?: string): UnifiConfigError {
  if (error instanceof UnifiConfigError) return error;
  if (error instanceof UnifiHttpError) {
    if ("cloud" in target && consoleNotFound(error)) {
      return new UnifiProbeError(say("errors.unifiTestConsoleUnknown"));
    }
    if (KEY_REJECTED.has(error.status)) {
      return new UnifiProbeError(say("errors.unifiTestKeyRejected"));
    }
    if (olderThanSupported(version)) {
      return new UnifiProbeError(say("errors.unifiTestTooOld", { version: version!, minimum: MIN_UNIFI_NETWORK_VERSION }));
    }
    if (error.status === 404 && version === undefined && "host" in target) {
      return new UnifiProbeError(
        target.host
          ? say("errors.unifiTestNotGateway", { host: target.host, minimum: MIN_UNIFI_NETWORK_VERSION })
          : say("errors.unifiTestNotGatewayUnnamed", { minimum: MIN_UNIFI_NETWORK_VERSION }),
      );
    }
    return new UnifiProbeError(say("errors.unifiTestGatewayError"));
  }
  if (error instanceof UnifiTimeoutError) return new UnifiProbeError(unreachable(target));
  const codes = causeCodes(error);
  if (codes.some((code) => UNTRUSTED_CERTIFICATE.has(code))) {
    return new UnifiProbeError(say("errors.unifiTestCertificate"));
  }
  if (codes.some((code) => UNREACHABLE.has(code))) return new UnifiProbeError(unreachable(target));
  return new UnifiProbeError(say("errors.unifiTestFailed"));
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
export function explainSyncFailure(error: unknown, cloud = false): Message | string {
  const raw = errorText(error);
  if (error instanceof UnifiConfigError) return raw;
  if (error instanceof UnifiHttpError) {
    if (cloud && consoleNotFound(error)) return raw;
    if (KEY_REJECTED.has(error.status)) return say("errors.gatewayKeyRejected");
    return error.status >= 500 && !cloud ? say("errors.gatewayProblem") : raw;
  }
  if (error instanceof UnifiTimeoutError) return say(cloud ? "errors.gatewayCloudUnreachable" : "errors.gatewayTimedOut");
  if (error instanceof UnifiNetworkError) {
    const codes = causeCodes(error);
    if (codes.some((code) => NEVER_CONNECTED.has(code))) return say(cloud ? "errors.gatewayCloudUnreachable" : "errors.gatewayUnreachable");
    if (!cloud && codes.some((code) => UNTRUSTED_CERTIFICATE.has(code))) return say("errors.gatewayUntrusted");
  }
  return raw;
}

const SYNC_FAILURE_CODES: Partial<Record<Message["key"], SyncFailureCode>> = {
  "errors.gatewayUntrusted": "untrusted_certificate",
  "errors.gatewayUnreachable": "unreachable",
  "errors.gatewayCloudUnreachable": "cloud_unreachable",
  "errors.gatewayProblem": "gateway_error",
  "errors.gatewayTimedOut": "timed_out",
  "errors.gatewayKeyRejected": "key_rejected",
};

/** Which failure a saved sync error is, for `lastRun.failure`; undefined for UniFi's own words, any other error, and one saved as a sentence. */
export function syncFailureCode(error: Message | string | null): SyncFailureCode | undefined {
  return error && typeof error !== "string" ? SYNC_FAILURE_CODES[error.key] : undefined;
}

/** `explainSyncFailure`, logging the raw error when its English differs, so the server log keeps the detail. */
export function syncErrorText(error: unknown, cloud = false): Message | string {
  const text = explainSyncFailure(error, cloud);
  const raw = error instanceof Error ? error.message : String(error);
  if (messageText(text, ENGLISH) !== raw) console.warn("UniFi sync step failed:", error);
  return text;
}
