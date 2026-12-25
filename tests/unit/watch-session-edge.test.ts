import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LAN_CONNECT_TIMEOUT_MS } from "@/lib/companion-request";
import { isEdgeUnavailable } from "@/lib/companion-trust";

/**
 * The watches' own clients (`native/familyfi-watch-session`, which the Apple Watch, Siri actions,
 * widgets, Live Activities and Wear OS run) decide when to try the next route as the phone does
 * (`isEdgeUnavailable`): an edge that can't reach FamilyFi, such as Cloudflare's 530 for a quick
 * tunnel that moved, is the route being down, so a watch moves on to the home route instead of
 * saying it can't reach FamilyFi.
 */
const ROOT = path.join(__dirname, "../../native/familyfi-watch-session");
const swift = readFileSync(path.join(ROOT, "apple/FFTrust.swift"), "utf8");
const kotlin = readFileSync(path.join(ROOT, "android/src/main/java/com/getfamilyfi/watchsession/Trust.kt"), "utf8");

/** The statuses the phone treats as an edge that can't reach FamilyFi, read from the shared rule. */
const edgeDown = Array.from({ length: 200 }, (_, index) => 400 + index).filter((status) => isEdgeUnavailable({ status, body: null }));

describe("the watch session's edge rule", () => {
  it("matches the phone's statuses for an edge that can't reach FamilyFi", () => {
    expect(edgeDown).toEqual([401, 403, 502, 503, 504, 530]);
    const down = edgeDown.filter((status) => status >= 500).join(", ");
    expect(swift).toContain(`[${down}].contains(status)`);
    expect(kotlin).toContain(`setOf(${down})`);
  });

  it("still lets FamilyFi's own error through on those statuses", () => {
    expect(isEdgeUnavailable({ status: 503, body: { error: { code: "unavailable", message: "FamilyFi is starting." } } })).toBe(false);
    expect(swift).toContain("contains(status) { return !isFamilyfiError(body) }");
    expect(kotlin).toContain("if (status in EDGE_ORIGIN_DOWN) return errorCode(body) == null");
  });
});

describe("the watch session's wait on a home-network route", () => {
  it("gives up as soon as the phone does when another route could answer", () => {
    const seconds = LAN_CONNECT_TIMEOUT_MS / 1000;
    expect(swift).toContain(`static let lanTimeout: TimeInterval = ${seconds}\n`);
    expect(kotlin).toContain(`LAN_CONNECT_TIMEOUT_SECONDS = ${seconds}L\n`);
    expect(swift).toContain('method == "GET" && another && route.transport == "lan"');
    expect(kotlin).toContain('method == "GET" && another && route.transport == "lan"');
  });
});
