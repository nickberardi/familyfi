import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import type { PendingEnrollment } from "@/lib/companion-pairing";
import { pendingHouseholdNote, pendingHouseholdSections, trustExplanation } from "@/lib/companion-setup";
import type { ConnectionRoute } from "@/lib/types";

const PIN = "p".repeat(43);
const FINGERPRINT = "f".repeat(43);
const route: ConnectionRoute = {
  id: "pairing",
  url: "https://familyfi.home",
  kind: "own",
  transport: "lan",
  trustMode: "pinned",
  spkiSha256: PIN,
  priority: 0,
  enabled: true,
  edgeAuth: "none",
  edgeTokenVersion: null,
};
const pending = (endpoint: ConnectionRoute): PendingEnrollment => ({
  code: { pairingId: "cm1", token: "token", endpoint, keyFingerprint: FINGERPRINT, edgeCredential: null },
  identity: {
    protocolVersion: 1,
    householdName: "A household",
    instanceId: "ff_home",
    publicKey: { kty: "OKP", crv: "Ed25519", x: "x" },
    keyFingerprint: FINGERPRINT,
  },
});

describe("confirming a household", () => {
  it("groups what the code said (the key kept secret) and what a pinned household proved", () => {
    expect(pendingHouseholdSections(pending(route), ENGLISH)).toEqual([
      {
        title: "Found in pairing code",
        rows: [
          { id: "server-address", label: "Server address", value: "https://familyfi.home", mono: true },
          { id: "one-time-pairing-key", label: "One-time pairing key", value: "cm1.token", mono: true, secret: true },
        ],
      },
      {
        title: "Verified household",
        rows: [
          { id: "household", label: "Household", value: "A household", mono: false },
          { id: "instance", label: "Instance", value: "ff_home", mono: true },
          { id: "key-fingerprint", label: "Key fingerprint", value: FINGERPRINT, mono: true },
          { id: "certificate", label: "Certificate", value: PIN, mono: true },
        ],
      },
    ]);
    expect(pendingHouseholdNote(pending(route), ENGLISH)).toBe("The server identity and certificate matched the pairing code.");
    expect(trustExplanation(pending(route), ENGLISH)).toMatch(/^FamilyFi issues its own certificate\. Trusting it pins this fingerprint/);
  });

  it("shows no certificate for a system-trusted route, and says ordinary HTTPS validation applies", () => {
    const system = { ...route, transport: "cloudflare" as const, trustMode: "system" as const, spkiSha256: null };
    expect(pendingHouseholdSections(pending(system), ENGLISH)[1]!.rows.map((row) => row.label)).toEqual(["Household", "Instance", "Key fingerprint"]);
    expect(pendingHouseholdNote(pending(system), ENGLISH)).toMatch(/passed HTTPS validation/);
    expect(trustExplanation(pending(system), ENGLISH)).toMatch(/^This route uses ordinary HTTPS validation\./);
  });
});
