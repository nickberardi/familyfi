import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { MANIFEST_SIGNATURE_INVALID } from "@/lib/companion-trust";
import type { PairedPhone } from "@/lib/types";
import {
  WATCH_MAX_GROUPS,
  enrollWatch,
  keepWatches,
  moveWatchGroup,
  listWatches,
  orderedWatchGroups,
  reconcileWatchSelection,
  reconcileWatches,
  removeWatch,
  renameWatch,
  watchCopy,
  watchDeviceGroupIds,
  watchEntryKey,
  watchForgotten,
  watchGroupIds,
  watchGroupsLine,
  watchIdForDevice,
  watchHouses,
  watchHousesProvisioning,
  watchProvisioning,
  withWatch,
  withWatchGroups,
  type WatchEnrollment,
  type WatchProvisioning,
} from "@/lib/watch";

const groups = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) => ({ id }));

/** A household key and a manifest it signs, as the server signs one (`signedEndpointManifest`). */
function household() {
  const keys = generateKeyPairSync("ed25519");
  const x = (keys.publicKey.export({ format: "jwk" }) as { x: string }).x;
  const manifest = (signer = keys) => {
    const bytes = Buffer.from(JSON.stringify({ instanceId: "ff_1", endpoints: [], edgeCredentials: [] }));
    return { signedPayload: bytes.toString("base64url"), signature: sign(null, bytes, signer.privateKey).toString("base64url") };
  };
  return { x, manifest };
}

const enrollment = (manifest: WatchEnrollment["connection"]["manifest"]): WatchEnrollment => ({
  device: { id: "w", displayName: "Apple Watch" },
  session: { username: "admin", displayName: "An adult", kind: "recovery", expiresAt: "e" },
  token: "t",
  refreshToken: "r",
  refreshExpiresAt: "re",
  connection: { manifest },
});

describe("watch", () => {
  it("keeps the chosen groups that still exist, once each, at most eight, in order", () => {
    expect(reconcileWatchSelection(["c", "gone", "a", "c"], groups)).toEqual(["c", "a"]);
    expect(reconcileWatchSelection(groups.map((group) => group.id), groups)).toHaveLength(WATCH_MAX_GROUPS);
    expect(orderedWatchGroups(["b", "a"], groups)).toEqual([{ id: "b" }, { id: "a" }]);
  });

  it("keeps each Watch's groups apart, by its lowercased id", () => {
    const selection = { watches: { "watch-1": { deviceId: "d1", groupIds: ["a"] }, "watch-2": { deviceId: "d2", groupIds: ["b", "c"] } }, timeZone: "America/New_York" };
    expect(watchGroupIds(selection, "WATCH-2")).toEqual(["b", "c"]);
    expect(watchGroupIds(selection, "watch-3")).toEqual([]);
    expect(watchGroupIds(null, "watch-1")).toEqual([]);
  });

  it("keeps a Watch's groups when it is set up again, and starts a new Watch with none", () => {
    const first = withWatch(null, "WATCH-1", "d1", "UTC");
    expect(first).toEqual({ watches: { "watch-1": { deviceId: "d1", groupIds: [] } }, timeZone: "UTC" });
    const chosen = { ...first, watches: { "watch-1": { deviceId: "d1", groupIds: ["a"] } } };
    const again = withWatch(chosen, "watch-1", "d1b", "America/New_York");
    expect(again.watches["watch-1"]).toEqual({ deviceId: "d1b", groupIds: ["a"] });
    expect(again.timeZone).toBe("America/New_York");
    expect(withWatch(again, "watch-2", "d2", "UTC").watches["watch-2"]).toEqual({ deviceId: "d2", groupIds: [] });
  });

  it("reconciles each Watch's groups and finds a Watch's entry by its paired device", () => {
    const selection = { watches: { "watch-1": { deviceId: "d1", groupIds: ["a", "gone"] }, "watch-2": { deviceId: "d2", groupIds: ["b", "b"] } }, timeZone: "UTC" };
    expect(reconcileWatches(selection, groups, "America/New_York")).toEqual({
      watches: { "watch-1": { deviceId: "d1", groupIds: ["a"] }, "watch-2": { deviceId: "d2", groupIds: ["b"] } },
      timeZone: "America/New_York",
    });
    expect(watchIdForDevice(selection, "d2")).toBe("watch-2");
    expect(watchIdForDevice(selection, "d3")).toBeNull();
    expect(watchIdForDevice(null, "d1")).toBeNull();
  });

  it("forgets the Watches no longer set up from this phone", () => {
    const selection = withWatch(withWatch(null, "watch-1", "d1", "UTC"), "watch-2", "d2", "UTC");
    expect(Object.keys(keepWatches(selection, ["d2"]).watches)).toEqual(["watch-2"]);
  });

  it("chooses a Watch's groups under its enrolled id, or its device id once the phone forgot it", () => {
    const kept = withWatch(null, "WATCH-1", "d1", "UTC");
    expect(watchEntryKey(kept, "d1")).toBe("watch-1");
    expect(watchForgotten(kept, "d1")).toBe(false);
    const chosen = withWatchGroups(kept, "d1", ["a", "b", "a"], "America/New_York");
    expect(chosen).toEqual({ watches: { "watch-1": { deviceId: "d1", groupIds: ["a", "b"] } }, timeZone: "America/New_York" });
    expect(watchDeviceGroupIds(chosen, "d1")).toEqual(["a", "b"]);
    // Forgotten: no entry for D2, so it gets one under its device id, and the other Watch keeps its own.
    expect(watchForgotten(chosen, "D2")).toBe(true);
    expect(watchDeviceGroupIds(chosen, "D2")).toEqual([]);
    const again = withWatchGroups(chosen, "D2", ["c"], "UTC");
    expect(again.watches).toEqual({ "watch-1": { deviceId: "d1", groupIds: ["a", "b"] }, d2: { deviceId: "D2", groupIds: ["c"] } });
    expect(watchForgotten(again, "D2")).toBe(false);
    // Choosing again updates that entry, never a second one, and never more than eight.
    const many = withWatchGroups(again, "D2", groups.map((group) => group.id), "UTC");
    expect(Object.keys(many.watches)).toEqual(["watch-1", "d2"]);
    expect(many.watches.d2!.groupIds).toHaveLength(8);
    expect(withWatchGroups(null, "d3", [], "UTC")).toEqual({ watches: { d3: { deviceId: "d3", groupIds: [] } }, timeZone: "UTC" });
  });

  it("moves a chosen group to a place in the order, clamped to the list", () => {
    expect(moveWatchGroup(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveWatchGroup(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveWatchGroup(["a", "b", "c"], "b", 9)).toEqual(["a", "c", "b"]);
    expect(moveWatchGroup(["a", "b", "c"], "b", -3)).toEqual(["b", "a", "c"]);
    expect(moveWatchGroup(["a", "b"], "x", 0)).toEqual(["a", "b"]);
  });

  it("names a Watch's groups on the phone's list, or says to choose them", () => {
    expect(watchGroupsLine(["Betsy"], false, ENGLISH)).toBe("Shows Betsy");
    expect(watchGroupsLine(["Betsy", "Cassie", "TV"], false, ENGLISH)).toBe("Shows Betsy, Cassie and TV");
    expect(watchGroupsLine(["A", "B", "C", "D", "E"], false, ENGLISH)).toBe("Shows A, B, C and 2 more");
    expect(watchGroupsLine([], false, ENGLISH)).toBe("No groups chosen yet");
    expect(watchGroupsLine(["Betsy"], true, ENGLISH)).toBe("Choose its groups again");
  });

  it("invites and claims the Watch in one call, with its id lowercased", async () => {
    const sent: unknown[] = [];
    const request = (async (path: string, init?: unknown) => {
      sent.push([path, init]);
      return {};
    }) as never;
    await enrollWatch(request, "ABC-123");
    expect(sent).toEqual([["/api/v1/paired/invites?claim=true", { method: "POST", body: { clientType: "app-watch", clientId: "abc-123" } }]]);
  });

  it("names the Watch when its platform tells the phone its name, and leaves a blank one to the household", async () => {
    const sent: unknown[] = [];
    const request = (async (path: string, init?: unknown) => {
      sent.push(init);
      return {};
    }) as never;
    await enrollWatch(request, "wear-1", "  Pixel Watch 3 ");
    await enrollWatch(request, "wear-2", "   ");
    expect(sent).toEqual([
      { method: "POST", body: { clientType: "app-watch", clientId: "wear-1", displayName: "Pixel Watch 3" } },
      { method: "POST", body: { clientType: "app-watch", clientId: "wear-2" } },
    ]);
  });

  it("sets up FamilyFi Me's Watch from FamilyFi Me", async () => {
    const sent: unknown[] = [];
    const request = (async (_path: string, init?: unknown) => {
      sent.push(init);
      return {};
    }) as never;
    await enrollWatch(request, "ME-1", undefined, "me-watch");
    expect(sent).toEqual([{ method: "POST", body: { clientType: "me-watch", clientId: "me-1" } }]);
  });

  it("words the Watch screen for the phone's platform", () => {
    const apple = watchCopy("apple", ENGLISH);
    const wear = watchCopy("wear", ENGLISH);
    expect([apple.setUp, apple.noWatch, apple.install]).toEqual(["Set up Watch", "No Apple Watch is paired with this iPhone.", null]);
    expect([wear.setUp, wear.noWatch, wear.install]).toEqual(["Set up watch", "No Wear OS watch is connected to this phone.", "Install on watch"]);
    // Every word is the same set of keys on both platforms, and only Wear OS names Google Play.
    expect(Object.keys(wear)).toEqual(Object.keys(apple));
    expect(JSON.stringify(apple)).not.toMatch(/Wear OS|Google Play/);
    expect(JSON.stringify(wear)).not.toMatch(/Apple|iPhone/);
  });

  it("hands the Watch its own tokens and its own signed manifest, never the phone's", () => {
    const home = household();
    const profile = { instanceId: "ff_1", publicKeyX: home.x, endpoints: [], deviceId: "phone-device" };
    const manifest = home.manifest();
    const payload = watchProvisioning("WATCH-1", enrollment(manifest), profile);
    expect(payload).toEqual({
      // As enrolled: lowercased.
      watchId: "watch-1",
      deviceId: "w",
      token: "t",
      expiresAt: "e",
      refreshToken: "r",
      refreshExpiresAt: "re",
      trust: { instanceId: "ff_1", publicKeyX: home.x },
      manifest,
    });
    expect(JSON.stringify(payload)).not.toContain("phone-device");
  });

  it("never hands the Watch a manifest the household's key did not sign", () => {
    const home = household();
    const forged = home.manifest(generateKeyPairSync("ed25519"));
    expect(() => watchProvisioning("watch-1", enrollment(forged), { instanceId: "ff_1", publicKeyX: home.x })).toThrow(ENGLISH.t(MANIFEST_SIGNATURE_INVALID));
  });

  it("lists the Watches this phone set up, removes one, and renames one", async () => {
    const watch = (id: string, parentDeviceId: string | null) => ({ id, parentDeviceId }) as PairedPhone;
    const sent: unknown[] = [];
    const request = (async (path: string, init?: unknown) => {
      sent.push([path, init]);
      return { devices: [watch("w1", "phone-1"), watch("w2", "phone-2")] };
    }) as never;
    expect((await listWatches(request, "phone-1")).map((each) => each.id)).toEqual(["w1"]);
    await removeWatch(request, { id: "w1" });
    await renameWatch(request, { id: "w1" }, "  Kitchen Watch ");
    expect(sent).toEqual([
      ["/api/v1/paired/devices?clientType=app-watch&status=active", undefined],
      ["/api/v1/paired/devices/w1", { method: "DELETE" }],
      ["/api/v1/paired/devices/w1", { method: "PATCH", body: { displayName: "Kitchen Watch" } }],
    ]);
  });

  describe("at more than one house", () => {
    const house = (houseId: string, name = houseId || "Home") => ({ houseId, name });

    it("lists the main house first, then as added, and shows the phone's house", () => {
      const listed = watchHouses([house("house-1", "Lake"), house(""), house("house-2", "City")], "house-2", "");
      expect(listed).toEqual({ v: 2, current: "house-2", main: "", houses: [house(""), house("house-1", "Lake"), house("house-2", "City")] });
      // Once the first house is removed, another is the main house.
      expect(watchHouses([house("house-1"), house("house-2")], null, "house-2").houses.map((h) => h.houseId)).toEqual(["house-2", "house-1"]);
    });

    it("passes on the phone's house as it is, even one the watch isn't set up at, else the main house", () => {
      expect(watchHouses([house("house-1"), house("")], "house-9", "").current).toBe("house-9");
      expect(watchHouses([house("house-1"), house("")], null, "").current).toBe("");
      // Set up only at a second house: the phone's main house still names the main house.
      expect(watchHouses([house("house-1")], null, "")).toMatchObject({ current: "", main: "" });
    });

    it("refuses no house, or a house twice", () => {
      expect(() => watchHouses([], "", "")).toThrow();
      expect(() => watchHouses([house(""), house("")], "", "")).toThrow();
    });

    it("refuses provisioning for two different watches", () => {
      const provisioning = (watchId: string) => ({ watchId }) as WatchProvisioning;
      const one = { ...house(""), provisioning: provisioning("w1") };
      expect(watchHousesProvisioning([one, { ...house("house-1"), provisioning: provisioning("w1") }], "", "").houses).toHaveLength(2);
      expect(() => watchHousesProvisioning([one, { ...house("house-1"), provisioning: provisioning("w2") }], "", "")).toThrow();
    });
  });
});
