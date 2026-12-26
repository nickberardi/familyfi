/** What a saved error needs from the text files: the same entries, taking the same values, for as long as it may be read. */
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import errors from "@/i18n/en/errors.json";
import rules from "@/i18n/en/rules.json";
import { say } from "@/i18n/message";
import { SYNC_FAILURE } from "@/lib/sync-copy";
import { syncFailureCode } from "@/server/unifi/explain";

const entries: Record<string, string> = errors;

/**
 * Every error FamilyFi saves, and the values saved with it. A row saved by an earlier release has only
 * these, so never rename or add one here: give the new sentence a new key, and keep the old entry.
 */
const SAVED: Record<string, string[]> = {
  // Household.connectionError, SyncRun.error and ChangeResult.error
  gatewayUnreachable: [],
  gatewayKeyRejected: [],
  gatewayUntrusted: [],
  gatewayTimedOut: [],
  gatewayCloudUnreachable: [],
  gatewayProblem: [],
  syncNoExternalZone: [],
  syncLockDnsKept: [],
  policyNotOursUpdate: ["policy"],
  policyNotOursDelete: ["policy"],
  coverageNoPolicy: ["group"],
  coverageNoZone: ["group"],
  // These and Household.checkupError
  unifiNotConfigured: [],
  unifiKeyUnreadable: [],
  unifiAddressOrConsole: [],
  unifiConsoleIdCharacters: [],
  unifiAddressMissing: [],
  unifiAddressIncomplete: [],
  unifiAddressNotHttps: [],
  unifiAddressPath: ["path"],
  // CheckupFinding.details.policies[].copyOf, beside SAVED_RULE_NAMES
  leftoverOfGroup: [],
  // Household.updateError
  updateUnreachable: ["address"],
  updateRefused: [],
  updateHttpStatus: ["status"],
  updateReplaceFailed: [],
  updateOtherVersion: ["asked", "running"],
  updateBackupFailed: ["reason", "running"],
  updateBackupNoReason: [],
  updateSkipped: [],
  updateScanFailed: [],
  updateNoContainer: [],
  updateNoNewerImage: [],
  updateNoResult: [],
  // ConnectionEndpoint.checkMessage
  pinNotResolved: ["host"],
  pinNoAnswer: ["count", "host"],
  routeCheckNotHttps: [],
  routeCheckRefused: ["address"],
  routeCheckUntrusted: ["address", "code"],
  routeCheckUnreached: ["address", "reason"],
  routeCheckOtherPin: ["address"],
  routeCheckRedirect: ["address", "status"],
  routeCheckStatus: ["address", "status"],
  routeCheckNotFamilyFi: ["address"],
  routeCheckOtherFamilyFi: ["address"],
  // UpstreamCheck.networkResults
  resolverNetworkOff: [],
  resolverNoDhcp: [],
  resolverDhcpRelay: [],
  resolverNoDhcpServer: [],
  resolverDhcpDnsInvalid: [],
  dnsUdpTimeout: [],
  dnsTcpTimeout: [],
  dnsTcpEnded: [],
  dnsReplyShort: [],
  dnsReplyOther: [],
  dnsReplyTruncated: [],
  dnsQueryProhibited: [],
  dnsQueryFailed: ["code"],
  dnsNameTruncated: [],
  dnsPointerTruncated: [],
  dnsLabelUnknown: [],
  dnsOptionTruncated: [],
  dnsExtendedErrorTruncated: [],
  dnsOptionHeaderTruncated: [],
  dnsHeaderShort: [],
  dnsNotResponse: [],
  dnsQuestionTruncated: [],
  dnsRecordMissing: [],
  dnsRecordTruncated: [],
  dnsRecordDataTruncated: [],
  dnsAddressLength: [],
};

/** The built-in rules a leftover policy is a copy of, saved in CheckupFinding.details.policies[].copyOf. */
const SAVED_RULE_NAMES = ["nameQuarantine", "nameLockDns", "nameCountries"];

const valuesOf = (text: string) => [...new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!))].sort();

describe("saved errors", () => {
  it.each(Object.entries(SAVED))("%s keeps the values it was saved with", (key, values) => {
    const forms = [key, `${key}_one`, `${key}_other`].flatMap((name) => entries[name] ?? []);
    expect(forms.length).toBeGreaterThan(0);
    for (const text of forms) expect(valuesOf(text)).toEqual(values);
  });

  it.each(SAVED_RULE_NAMES)("rules.%s is there, and takes no values", (key) => {
    const text = (rules as Record<string, string>)[key];
    expect(text).toBeTruthy();
    expect(valuesOf(text!)).toEqual([]);
  });

  it("says a failed sync in the English an app knows it by when no `failure` is sent", () => {
    const sentences = {
      untrusted_certificate: [say("errors.gatewayUntrusted"), SYNC_FAILURE.untrustedCertificate],
      unreachable: [say("errors.gatewayUnreachable"), SYNC_FAILURE.unreachable],
      cloud_unreachable: [say("errors.gatewayCloudUnreachable"), SYNC_FAILURE.cloudUnreachable],
      gateway_error: [say("errors.gatewayProblem"), SYNC_FAILURE.gatewayError],
      timed_out: [say("errors.gatewayTimedOut"), SYNC_FAILURE.timedOut],
      key_rejected: [say("errors.gatewayKeyRejected"), SYNC_FAILURE.keyRejected],
    } as const;
    for (const [code, [message, sentence]] of Object.entries(sentences)) {
      expect((ENGLISH.t as (key: string) => string)(message.key)).toBe(sentence);
      expect(syncFailureCode(message)).toBe(code);
      // The sentence itself is one an earlier version saved: the app reads that.
      expect(syncFailureCode(sentence)).toBeUndefined();
    }
    expect(syncFailureCode(say("errors.syncNoExternalZone"))).toBeUndefined();
    expect(syncFailureCode(null)).toBeUndefined();
  });
});
