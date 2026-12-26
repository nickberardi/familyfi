import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { choosePairedAppDevice, deleteDevice, notPairedAppDevice, renameDevice, setQuarantineEnforced } from "@/lib/device-writes";
import { applyMutationResult, asMutationPayload } from "@/lib/household-state";
import { assignDevices } from "@/lib/group-writes";
import type { HouseholdStore, MutateOptions } from "@/lib/household-store";
import type { Device, Group } from "@/lib/types";

function recorder() {
  const sent: { path: string; init?: { method?: string; body?: unknown } }[] = [];
  let options: MutateOptions | undefined;
  const mutate: HouseholdStore["mutate"] = async (run, opts) => {
    options = opts;
    await run(async (path, init) => {
      sent.push({ path, init });
      return {} as never;
    });
    return undefined;
  };
  return { mutate, sent, options: () => options };
}

describe("device writes", () => {
  it("deletes a device by its encoded MAC and drops it from the list at once", async () => {
    const { mutate, sent, options } = recorder();
    await deleteDevice(mutate, { mac: "02:00:00:00:00:0a" });
    expect(sent).toEqual([{ path: "/api/v1/devices/02%3A00%3A00%3A00%3A00%3A0a", init: { method: "DELETE" } }]);
    const kept = { mac: "02:00:00:00:00:0b" } as Device;
    const lists = { groups: [] as Group[], devices: [{ mac: "02:00:00:00:00:0a" } as Device, kept] };
    expect(options()?.optimistic?.(lists).devices).toEqual([kept]);
  });

  it("turns quarantine on and off through the household settings", async () => {
    const { mutate, sent } = recorder();
    await setQuarantineEnforced(mutate, false);
    await setQuarantineEnforced(mutate, true);
    expect(sent).toEqual([
      { path: "/api/v1/settings/household", init: { method: "PUT", body: { quarantineEnforced: false } } },
      { path: "/api/v1/settings/household", init: { method: "PUT", body: { quarantineEnforced: true } } },
    ]);
  });
});

describe("a paired app's device on the network", () => {
  it("chooses it or says it isn't the one, and never takes the paired device answered for a device on the network", async () => {
    const paired = { device: { id: "me-1", displayName: "Leo’s iPad", clientType: "me", networkMac: "02:00:00:00:00:0a" } };
    const results: unknown[] = [];
    const sent: unknown[] = [];
    const mutate: HouseholdStore["mutate"] = async (run) => {
      results.push(
        await run(async (path, init) => {
          sent.push([path, init?.method, init?.body]);
          return paired as never;
        }),
      );
      return undefined;
    };
    await choosePairedAppDevice(mutate, "me-1", "02:00:00:00:00:0a");
    await notPairedAppDevice(mutate, { mac: "02:00:00:00:00:0b", pairedApp: { id: "me-1", clientType: "me", displayName: "Leo’s iPad" } });
    expect(sent).toEqual([
      ["/api/v1/paired/devices/me-1", "PATCH", { networkMac: "02:00:00:00:00:0a" }],
      ["/api/v1/paired/devices/me-1", "PATCH", { notThisMac: "02:00:00:00:00:0b" }],
    ]);
    // The answer's `device` is the paired app: in the household's lists it would be a device with no MAC or name.
    const lists = { groups: [] as Group[], devices: [{ mac: "02:00:00:00:00:0a", hostname: "iPad" } as Device] };
    for (const result of results) expect(applyMutationResult(lists, asMutationPayload(result)).devices).toEqual(lists.devices);
  });
});

describe("naming a device and putting several in a group", () => {
  it("names a device in FamilyFi, and an empty name goes back to UniFi's", async () => {
    const { mutate, sent, options } = recorder();
    await renameDevice(mutate, { mac: "02:00:00:00:00:0a" }, "  Leo’s iPad ");
    await renameDevice(mutate, { mac: "02:00:00:00:00:0a" }, " ");
    expect(sent.map((item) => [item.path, item.init?.method, item.init?.body])).toEqual([
      ["/api/v1/devices/02%3A00%3A00%3A00%3A00%3A0a", "PATCH", { name: "Leo’s iPad" }],
      ["/api/v1/devices/02%3A00%3A00%3A00%3A00%3A0a", "PATCH", { name: null }],
    ]);
    const lists = { groups: [] as Group[], devices: [{ mac: "02:00:00:00:00:0a", name: "Old" } as Device] };
    expect(options()?.optimistic?.(lists).devices[0]).not.toHaveProperty("name");
  });

  it("assigns each device through its own call, moves them all at once, and reads again when one fails part way", async () => {
    const sent: string[] = [];
    let optimistic: MutateOptions["optimistic"];
    let reloads = 0;
    const store = {
      mutate: (async (run, opts) => {
        optimistic = opts?.optimistic;
        try {
          return (await run(async (path) => {
            sent.push(path);
            if (sent.length === 3) throw new Error("gateway");
            return { device: {}, change: { changeId: "c" } } as never;
          })) as never;
        } catch {
          return undefined;
        }
      }) as HouseholdStore["mutate"],
      reload: async () => {
        reloads += 1;
      },
    };
    const devices = ["02:00:00:00:00:01", "02:00:00:00:00:02", "02:00:00:00:00:03"].map((mac) => ({ mac }));
    await assignDevices(store, devices, { id: "leo", name: "Leo" }, ENGLISH);
    expect(sent).toEqual(devices.map((device) => `/api/v1/devices/${encodeURIComponent(device.mac)}/assignment`));
    expect(reloads).toBe(1);
    const lists = { groups: [{ id: "leo", deviceCount: 0 } as Group], devices: devices.map((device) => ({ ...device, groupId: null, assignment: "quarantined" }) as Device) };
    const moved = optimistic!(lists);
    expect(moved.devices.every((device) => device.groupId === "leo" && device.assignment === "assigned")).toBe(true);
  });
});
