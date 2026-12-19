import { describe, expect, it } from "vitest";
import { parseMeRoutineReport } from "@/lib/me-protection";

const full = { appliedAt: "2026-12-19T20:30:00.000Z", refused: ["rule-1"], unmatched: ["profile-1"], authorization: "child", notices: "allowed" };

describe("parseMeRoutineReport", () => {
  it("accepts a full report", () => {
    expect(parseMeRoutineReport(full)).toEqual(full);
    expect(parseMeRoutineReport({ ...full, refused: [], unmatched: [], authorization: "individual", notices: "notDetermined" })).not.toBeNull();
  });

  it("refuses a missing or wrong field", () => {
    for (const key of Object.keys(full)) {
      const rest: Record<string, unknown> = { ...full };
      delete rest[key];
      expect(parseMeRoutineReport(rest), `missing ${key}`).toBeNull();
    }
    expect(parseMeRoutineReport(null)).toBeNull();
    expect(parseMeRoutineReport("report")).toBeNull();
    expect(parseMeRoutineReport({ ...full, appliedAt: "yesterday" })).toBeNull();
    expect(parseMeRoutineReport({ ...full, appliedAt: 5 })).toBeNull();
    expect(parseMeRoutineReport({ ...full, refused: "rule-1" })).toBeNull();
    expect(parseMeRoutineReport({ ...full, unmatched: [1] })).toBeNull();
    expect(parseMeRoutineReport({ ...full, refused: [""] })).toBeNull();
  });

  it("refuses an authorization or notices it does not know", () => {
    expect(parseMeRoutineReport({ ...full, authorization: "parent" })).toBeNull();
    expect(parseMeRoutineReport({ ...full, notices: "maybe" })).toBeNull();
  });

  it("caps each list at 64 ids of at most 64 characters", () => {
    expect(parseMeRoutineReport({ ...full, refused: Array.from({ length: 64 }, (_, i) => `r${i}`) })).not.toBeNull();
    expect(parseMeRoutineReport({ ...full, refused: Array.from({ length: 65 }, (_, i) => `r${i}`) })).toBeNull();
    expect(parseMeRoutineReport({ ...full, unmatched: Array.from({ length: 65 }, (_, i) => `p${i}`) })).toBeNull();
    expect(parseMeRoutineReport({ ...full, unmatched: ["x".repeat(64)] })).not.toBeNull();
    expect(parseMeRoutineReport({ ...full, unmatched: ["x".repeat(65)] })).toBeNull();
  });
});
