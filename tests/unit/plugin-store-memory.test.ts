import { describe, expect, it } from "vitest";
import { memoryPluginStore } from "@/server/plugin-values";

describe("memory plugin store", () => {
  it("the memory store gets, sets, removes and lists by prefix", async () => {
    const store = memoryPluginStore();
    expect(await store.get("object:b")).toBeNull();
    await store.set("object:b", { externalId: "2" });
    await store.set("object:a", { externalId: "1" });
    await store.set("other", true);
    await store.set("object:a", { externalId: "3" });
    expect(await store.get("object:a")).toEqual({ externalId: "3" });
    expect((await store.list("object:")).map((row) => [row.key, row.value])).toEqual([
      ["object:a", { externalId: "3" }],
      ["object:b", { externalId: "2" }],
    ]);
    expect((await store.list()).map((row) => row.key)).toEqual(["object:a", "object:b", "other"]);
    await store.remove("object:a");
    await store.remove("missing");
    expect(await store.get("object:a")).toBeNull();
    expect((await store.list()).map((row) => row.key)).toEqual(["object:b", "other"]);
  });
});
