import { describe, expect, it } from "vitest";
import { offerOf } from "@/server/filters/catalog";

const capabilities = (schedule: boolean) => ({ policy: { schedule, state: true } }) as never;

describe("what the rule editor is offered", () => {
  it("is the catalog without apps and app categories, and whether the filter holds windows", async () => {
    const catalog = async () => [
      { key: "FAMILY", area: "parental" as const, name: "Basic filtering" },
      { key: "dpi:13", area: "more" as const, name: "Shopping" },
      { key: "app:3", area: "more" as const, name: "Chat" },
    ];
    expect(await offerOf({ catalog, capabilities: capabilities(false) })).toEqual({ catalog: [{ key: "FAMILY", area: "parental", name: "Basic filtering" }], filterSchedules: false });
  });

  it("is no catalog when the filter can't be read", async () => {
    const catalog = async () => {
      throw new Error("unreachable");
    };
    expect(await offerOf({ catalog, capabilities: capabilities(true) })).toEqual({ catalog: null, filterSchedules: true });
  });
});
