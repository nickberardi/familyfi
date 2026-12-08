import { describe, expect, it } from "vitest";
import { groupPageSummary, groupPageTitle } from "@/lib/group-page";
import type { Group } from "@/lib/types";

const row = (name: string, access: Group["access"], kind: Group["kind"] = "family") => ({ id: name, name, access, kind });

describe("group page heading", () => {
  it("titles each page", () => {
    expect(groupPageTitle("family")).toBe("Family");
    expect(groupPageTitle("things")).toBe("Things");
  });

  it("names who is blocked and who is in a no-internet window on Family", () => {
    expect(groupPageSummary("family", [row("A child", "paused"), row("A teen", "blocked"), row("Another teen", "blocked"), row("An adult", "available")])).toBe(
      "A child blocked · A teen and Another teen in a no-internet window",
    );
    expect(groupPageSummary("family", [row("A child", "paused")])).toBe("A child blocked");
  });

  it("names whose card reads Limited, after who is blocked", () => {
    expect(groupPageSummary("family", [row("A child", "paused"), row("A teen", "available"), row("An adult", "available")], new Set(["A teen"]))).toBe(
      "A child blocked · A teen limited",
    );
    expect(groupPageSummary("family", [row("A teen", "available"), row("Printers", "available", "things")], new Set(["A teen", "Printers"]))).toBe("A teen limited");
    expect(groupPageSummary("family", [row("A child", "paused")], new Set(["A child"]))).toBe("A child blocked");
  });

  it("says everyone is online, ignoring Things groups", () => {
    expect(groupPageSummary("family", [row("An adult", "available"), row("Printers", "paused", "things")])).toBe("Everyone online right now");
  });

  it("describes the Things page", () => {
    expect(groupPageSummary("things", [])).toBe("Device groups that are not a person");
  });
});
