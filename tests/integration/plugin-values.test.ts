import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { pluginStore, ruleFilterRows, ruleFilterValues, saveRuleFilterValues } from "@/server/plugin-values";
import { resetDatabase } from "../helpers/db";

describe("plugin values", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("a store keeps its values apart from another plugin's and another scope's", async () => {
    const mine = pluginStore({ plugin: "unifi", scope: "console-1:site-1" });
    const otherScope = pluginStore({ plugin: "unifi", scope: "console-1:site-2" });
    const otherPlugin = pluginStore({ plugin: "other", scope: "console-1:site-1" });
    await mine.set("key", "mine");
    await otherScope.set("key", "other scope");
    await otherPlugin.set("key", "other plugin");
    expect(await mine.get("key")).toBe("mine");
    expect(await otherScope.get("key")).toBe("other scope");
    expect(await otherPlugin.get("key")).toBe("other plugin");
    await mine.remove("key");
    expect(await mine.get("key")).toBeNull();
    expect(await otherScope.get("key")).toBe("other scope");
    expect(await otherPlugin.get("key")).toBe("other plugin");
  });

  it("set replaces, remove forgets, and list takes a prefix", async () => {
    const store = pluginStore({ plugin: "unifi", scope: "console-1:site-1" });
    await store.set("object:b", { externalId: "2" });
    await store.set("object:a", { externalId: "1" });
    await store.set("note", true);
    await store.set("object:a", { externalId: "3" });
    expect(await store.get("object:a")).toEqual({ externalId: "3" });
    const listed = await store.list<{ externalId: string }>("object:");
    expect(listed.map((row) => [row.key, row.value])).toEqual([
      ["object:a", { externalId: "3" }],
      ["object:b", { externalId: "2" }],
    ]);
    expect(listed[0]).toMatchObject({ houseId: "default", plugin: "unifi", scope: "console-1:site-1" });
    await store.remove("object:a");
    await store.remove("missing");
    expect((await store.list()).map((row) => row.key)).toEqual(["note", "object:b"]);
  });

  it("a rule's selections are replaced whole", async () => {
    await prisma().$transaction((tx) => saveRuleFilterValues(tx, "unifi", "r1", { SAFE_SEARCH: true, FAMILY: true }));
    await prisma().$transaction((tx) => saveRuleFilterValues(tx, "unifi", "r2", { FAMILY: true }));
    await prisma().$transaction((tx) => saveRuleFilterValues(tx, "unifi", "r1", { FAMILY: true }));
    const values = await ruleFilterValues("unifi", ["r1", "r2", "r3"]);
    expect(Object.fromEntries(values)).toEqual({ r1: { FAMILY: true }, r2: { FAMILY: true }, r3: {} });
    const rows = await ruleFilterRows("unifi", ["r1"]);
    expect(rows.get("r1")!.FAMILY).toMatchObject({ plugin: "unifi", scope: "rule:r1", key: "FAMILY", value: true });
  });
});
