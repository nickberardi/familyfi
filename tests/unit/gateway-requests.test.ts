import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { REQUEST_FIGURES, requestFigure } from "@/lib/settings-copy";

describe("FamilyFi's requests to the gateway", () => {
  it("says how many requests FamilyFi sent lately, how often, and how many failed", () => {
    const requests = { windowSec: 300, total: 62, errors: 1, endpoints: [] };
    expect(REQUEST_FIGURES.map((figure) => requestFigure(figure, requests, ENGLISH))).toEqual([
      { value: "62", label: "requests" },
      { value: "12.4", label: "a minute" },
      { value: "1", label: "failed" },
    ]);
    expect(requestFigure("total", { ...requests, total: 1 }, ENGLISH)).toEqual({ value: "1", label: "request" });
    expect(ENGLISH.t("settings.gatewayRequestsWindow", { minutes: requests.windowSec / 60 })).toBe("Last 5 min");
  });
});
