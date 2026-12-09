import { describe, expect, it } from "vitest";
import { checkupCopy, gatewayDriftFindings, updateFindings, type CheckupDrift } from "@/lib/checkup";
import { checkupResult, healthFinding, updateHealthFindings } from "@/server/plugins/unifi/health";

// Issue 620 PR8b: Checkup's drift and update findings now pass through the health provider's
// {code, severity, text, fix} findings. What Checkup stores must be exactly what it stored before.

const drifts: CheckupDrift[] = [
  {
    rule: { id: "rule-1", name: "Bedtime" },
    group: { id: "group-1", name: "Kids", kind: "family" },
    changes: [{ field: "devices", familyfi: ["Tablet"], gateway: ["Tablet", "Laptop"] }],
    seenAt: "2026-12-01T10:00:00.000Z",
    putBack: true,
  },
  {
    rule: { id: "quarantine", name: "Quarantine" },
    changes: [{ field: "enabled", familyfi: true, gateway: false }],
    seenAt: "2026-12-02T10:00:00.000Z",
    putBack: false,
  },
] as CheckupDrift[];

const update = { status: "ok", available: true, currentVersion: "2.4.0", latestVersion: "2.5.0" } as Parameters<typeof updateFindings>[0];

describe("UniFi health findings", () => {
  it("give Checkup exactly the drift findings it recorded before", () => {
    const before = gatewayDriftFindings(drifts);
    expect(before.length).toBeGreaterThan(0);
    expect(before.map(healthFinding).map(checkupResult)).toStrictEqual(before);
  });

  it("give Checkup exactly the update finding it recorded before, and keep an unanswered check apart", () => {
    expect(updateHealthFindings(update)!.map(checkupResult)).toStrictEqual(updateFindings(update));
    expect(updateHealthFindings({ ...update!, available: false })).toStrictEqual([]);
    expect(updateHealthFindings(null)).toBeNull();
  });

  it("word each finding in Checkup's own words", () => {
    for (const result of [...gatewayDriftFindings(drifts), ...updateFindings(update)!]) {
      const finding = healthFinding(result);
      const copy = checkupCopy(result);
      expect(finding.code).toBe(result.check);
      expect(finding.text).toBe(copy.title);
      expect(finding.fix).toBe(copy.fix.length ? copy.fix.join("\n") : undefined);
      expect(["info", "warning"]).toContain(finding.severity);
    }
  });

  it("refuses a code Checkup has no check for", () => {
    expect(() => checkupResult({ code: "made_up", severity: "info", text: "x" })).toThrow();
  });
});
