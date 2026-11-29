import type { HouseList } from "@/lib/companion-houses";
import type { CompanionSession, SecureStorage } from "@/lib/companion-session";
import { describe, expect, it, vi } from "vitest";

import { createHouseShell } from "@/lib/house-shell";

import {
  fakeList,
  fakeSession,
  type FakeSession,
} from "../helpers/house-fakes";

function setup(paired: FakeSession[], storage = memoryStorage()) {
  const list = fakeList(paired);
  const idle = fakeSession("idle");
  const mainLeft = vi.fn();
  const network = { key: "wifi:home" as string | null };
  const shell = createHouseShell({
    networkKey: () => network.key,
    storage,
    list: list as unknown as HouseList,
    idle: idle as unknown as CompanionSession,
    joinNetwork: vi.fn(),
    mainLeft,
  });
  return { list, idle, shell, mainLeft, network, storage };
}

function memoryStorage(): SecureStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    delete: async (key) => void values.delete(key),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the screens' session across houses", () => {
  it("shows a loading session until the houses are read, then the house the phone is at", async () => {
    const home = fakeSession("Home", "signedIn");
    home.become("signedIn");
    const { shell, idle } = setup([home]);
    expect(shell.shown()).toBe(idle);
    await shell.load();
    expect(shell.shown()).toBe(home);
    expect(shell.deviceHouseShown()).toBe(true);
  });

  it("pairs the first house through setup, with a session that has read its keys", async () => {
    const { shell, list } = setup([]);
    await shell.load();
    const pairing = list.made[0]!;
    expect(shell.shown()).toBe(pairing);
    expect(pairing.getState().status).toBe("unpaired");
    pairing.become("signedIn");
    await flush();
    expect(list.getState().houses.map((house) => house.id)).toEqual([""]);
    expect(shell.shown()).toBe(pairing);
    // The first pairing is no "Add a house": it says nothing.
    expect(shell.getState().added).toBeNull();
  });

  it("adds a house over the one shown, then moves to it and says so", async () => {
    const home = fakeSession("Home");
    home.become("signedIn");
    const { shell, list } = setup([home]);
    await shell.load();
    shell.addHouse();
    const lake = list.made[0]!;
    // The house shown stays until the new one has read its keys: a loading session draws nothing.
    expect(shell.shown()).toBe(home);
    expect(shell.deviceHouseShown()).toBe(false);
    await flush();
    expect(shell.shown()).toBe(lake);
    expect(lake.getState().status).toBe("unpaired");
    lake.become("signedIn");
    // Back on the house shown before at once, while the new one joins.
    expect(shell.shown()).toBe(home);
    await flush();
    expect(shell.shown()).toBe(lake);
    expect(shell.getState().added).toBe("added");
    // Showing a house other than the main one: the phone's own things stay with the main house.
    expect(shell.deviceHouseShown()).toBe(false);
    await shell.switchTo("");
    expect(shell.shown()).toBe(home);
    expect(shell.deviceHouseShown()).toBe(true);
  });

  it("never shows a household already on the list, and says nothing changed", async () => {
    const home = fakeSession("Home");
    home.become("signedIn");
    const { shell, list } = setup([home]);
    await shell.load();
    shell.addHouse();
    const twin = list.made[0]!;
    await flush();
    const shownWhile: unknown[] = [];
    twin.subscribe(() => shownWhile.push(shell.shown()));
    twin.become("signedIn", "Home");
    await flush();
    expect(shownWhile.every((session) => session === home)).toBe(true);
    expect(shell.shown()).toBe(home);
    expect(shell.getState().added).toBe("already_paired");
    expect(list.getState().houses).toHaveLength(1);
  });

  it("cancels Add a house back to the house shown", async () => {
    const home = fakeSession("Home");
    home.become("signedIn");
    const { shell, list } = setup([home]);
    await shell.load();
    shell.addHouse();
    await shell.cancelAddHouse();
    expect(list.cancelAdding).toHaveBeenCalled();
    expect(shell.shown()).toBe(home);
    expect(shell.deviceHouseShown()).toBe(true);
  });

  it("pairs again once the last house leaves, even after a cancelled add", async () => {
    const home = fakeSession("Home");
    home.become("signedIn");
    const { shell, list, mainLeft } = setup([home]);
    await shell.load();
    shell.addHouse();
    list.leave("");
    await shell.cancelAddHouse();
    const pairing = list.made.at(-1)!;
    expect(shell.shown()).toBe(pairing);
    expect(pairing.getState().status).toBe("unpaired");
    expect(mainLeft).toHaveBeenCalledTimes(1);
  });

  it("forgets what the phone kept only when the main house leaves", async () => {
    const home = fakeSession("Home");
    const lake = fakeSession("Lake");
    home.become("signedIn");
    lake.become("signedIn");
    const { shell, list, mainLeft } = setup([home, lake]);
    await shell.load();
    list.leave("house-1");
    expect(mainLeft).not.toHaveBeenCalled();
    await list.setCurrent(null);
    list.leave("");
    expect(mainLeft).toHaveBeenCalledTimes(1);
    expect(shell.getState().list.houses).toHaveLength(0);
    expect(shell.shown()).toBe(list.made[0]);
  });

  it("shows the house the phone is at, but a house chosen by hand holds until the network changes", async () => {
    const home = fakeSession("Home");
    const lake = fakeSession("Lake");
    home.become("signedIn");
    lake.become("signedIn");
    const { shell, network } = setup([home, lake]);
    await shell.load();
    await shell.showDetected("house-1");
    expect(shell.shown()).toBe(lake);
    await shell.switchTo("");
    await shell.showDetected("house-1");
    expect(shell.shown()).toBe(home);
    network.key = "wifi:lake";
    await shell.showDetected("house-1");
    expect(shell.shown()).toBe(lake);
    // Once detection has taken over again, the next answer moves it without waiting.
    await shell.showDetected("");
    expect(shell.shown()).toBe(home);
  });

  it("keeps the house chosen by hand on the phone, so it still holds after the app restarts", async () => {
    const home = fakeSession("Home");
    const lake = fakeSession("Lake");
    home.become("signedIn");
    lake.become("signedIn");
    const first = setup([home, lake]);
    await first.shell.load();
    await first.shell.switchTo("house-1");
    const again = setup([home, lake], first.storage);
    await again.shell.load();
    await again.list.setCurrent("house-1");
    await again.shell.showDetected("");
    expect(again.shell.shown()).toBe(lake);
    // At launch the system may not have said which network the phone is on: nothing moves, and the
    // choice stays.
    again.network.key = "other";
    await again.shell.showDetected("");
    expect(again.shell.shown()).toBe(lake);
    expect(first.storage.values.has("houses.chosen")).toBe(true);
    again.network.key = "wifi:lake";
    await again.shell.showDetected("");
    expect(again.shell.shown()).toBe(home);
    expect(first.storage.values.has("houses.chosen")).toBe(false);
  });

  it("lets detection move the phone again once the house chosen by hand is removed", async () => {
    const home = fakeSession("Home");
    const lake = fakeSession("Lake");
    home.become("signedIn");
    lake.become("signedIn");
    const cabin = fakeSession("Cabin");
    cabin.become("signedIn");
    const { shell, list } = setup([home, lake, cabin]);
    await shell.load();
    await shell.switchTo("house-2");
    list.leave("house-2");
    await shell.showDetected("house-1");
    expect(shell.shown()).toBe(lake);
  });

  it("never moves the phone while a house is being added, nor while the add finishes, and holds the house just added", async () => {
    const home = fakeSession("Home");
    const lake = fakeSession("Lake");
    home.become("signedIn");
    lake.become("signedIn");
    const { shell, list } = setup([home, lake]);
    await shell.load();
    shell.addHouse();
    await flush();
    await shell.showDetected("house-1");
    expect(list.setCurrent).not.toHaveBeenCalled();
    // The add's pairing signs in; while the list takes it, a detection that lands changes nothing.
    let finish!: () => void;
    const slow = new Promise<void>((resolve) => (finish = resolve));
    const added = list.added.getMockImplementation()!;
    list.added.mockImplementationOnce(async () => {
      await slow;
      return added();
    });
    list.made[0]!.become("signedIn");
    await shell.showDetected("house-1");
    expect(list.setCurrent).not.toHaveBeenCalled();
    finish();
    await flush();
    const newest = list.getState().houses.at(-1)!;
    expect(shell.shown()).toBe(newest.session);
    // The house just added holds, as if chosen by hand, on this network.
    await shell.showDetected("house-1");
    expect(shell.shown()).toBe(newest.session);
  });
});
