import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { wordsFor } from "@/i18n/tables";
import { createCompanionRequest, type TransportRequest } from "@/lib/companion-request";
import type { ConnectionRoute } from "@/lib/types";

const ROUTE: ConnectionRoute = {
  id: "r-tunnel",
  url: "https://familyfi.example",
  kind: "own",
  transport: "cloudflare",
  trustMode: "system",
  spkiSha256: null,
  priority: 0,
  enabled: true,
  edgeAuth: "none",
  edgeTokenVersion: null,
} as ConnectionRoute;

describe("the language a companion asks FamilyFi for", () => {
  it("is the one on its screens, never the phone's list, as it is when each request is sent", async () => {
    const sent: TransportRequest[] = [];
    // A phone in Dutch, which FamilyFi has no text in: its screens are English.
    let words = wordsFor("nl-NL");
    const request = createCompanionRequest(
      async (asked) => {
        sent.push(asked);
        return { status: 200, headers: {}, body: "{}" };
      },
      { words: () => words, routes: () => [ROUTE], edgeCredentials: () => [] },
    );
    await request("/api/v1/groups");
    words = wordsFor("de-AT");
    await request("/api/v1/groups");
    await request("/api/v1/groups", { method: "POST", body: {} });
    expect(sent.map(({ headers }) => headers["Accept-Language"])).toEqual(["en", "de-AT", "de-AT"]);
  });

  it("is sent by both watches' own clients", () => {
    const read = (file: string) => readFileSync(path.join(__dirname, "../../native/familyfi-watch-session", file), "utf8");
    expect(read("apple/FFDeviceClient.swift")).toContain('request.setValue(language(), forHTTPHeaderField: "Accept-Language")');
    expect(read("apple/FFDeviceClient.swift")).toContain("language: @escaping @Sendable () -> String = { FFWords.locale.identifier(.bcp47) }");
    expect(read("android/src/main/java/com/getfamilyfi/watchsession/DeviceClient.kt")).toContain('header("Accept-Language", language())');
  });
});
