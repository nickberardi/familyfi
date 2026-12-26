import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/words";
import { searchCatalog } from "@/lib/rule-catalog";

describe("the rule catalog", () => {
  it("asks the gateway's catalog, filtered when there is a search", async () => {
    const asked: string[] = [];
    const request = async <T,>(path: string) => {
      asked.push(path);
      return (path.includes("applications") ? { applications: [{ id: 1, name: "Chat" }] } : {}) as T;
    };
    expect(await searchCatalog(request, "app", "chat & more")).toEqual([{ id: 1, name: "Chat" }]);
    expect(await searchCatalog(request, "category", "")).toEqual([]);
    expect(asked).toEqual(["/api/v1/dpi/applications?filter=chat%20%26%20more", "/api/v1/dpi/categories"]);
  });
});
