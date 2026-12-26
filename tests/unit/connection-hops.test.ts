import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { OFFLINE_AFTER_FAILURES, hopLinks, isOffline, retryDelay } from "@/lib/connection-hops";

describe("connection hops", () => {
  it("retries quickly, then steadily, and says offline only after failures in a row", () => {
    expect([1, 2, 3, 4, 9].map(retryDelay)).toEqual([2_000, 4_000, 8_000, 15_000, 15_000]);
    expect(isOffline(OFFLINE_AFTER_FAILURES - 1)).toBe(false);
    expect(isOffline(OFFLINE_AFTER_FAILURES)).toBe(true);
    expect(OFFLINE_AFTER_FAILURES).toBeGreaterThan(1);
  });

  it("marks the diagram's links", () => {
    expect(hopLinks("connected", { connectionStatus: "connected" }, ENGLISH)).toEqual({
      phone: { tone: "on", mark: "ok", label: "Connected" },
      unifi: { tone: "on", mark: "ok", label: "Connected" },
    });
    expect(hopLinks("connected", { connectionStatus: "error" }, ENGLISH).unifi).toEqual({ tone: "danger", mark: "failed", label: "Can’t reach your gateway" });
    expect(hopLinks("connected", { connectionStatus: "unconfigured" }, ENGLISH).unifi).toEqual({ tone: "muted", mark: "off", label: "Not set up" });
    expect(hopLinks("connected", null, ENGLISH).unifi).toEqual({ tone: "muted", mark: "unknown", label: "Unknown" });
    expect(hopLinks("checking", { connectionStatus: "connected" }, ENGLISH)).toEqual({
      phone: { tone: "muted", mark: "trying", label: "Checking" },
      unifi: { tone: "muted", mark: "unknown", label: "Unknown" },
    });
  });

  it("draws nothing alarming while the device tries, and never the server's last answer as current", () => {
    expect(hopLinks("trying", { connectionStatus: "error" }, ENGLISH)).toEqual({
      phone: { tone: "muted", mark: "trying", label: "Trying" },
      unifi: { tone: "muted", mark: "unknown", label: "Unknown" },
    });
  });
});
