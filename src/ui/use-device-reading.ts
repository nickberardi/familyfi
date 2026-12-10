"use client";

import { useEffect, useState } from "react";

import { withDeviceTimes } from "@/lib/device-detail";
import { REFRESH_MS, type HouseholdStore } from "@/lib/household-store";
import type { Device } from "@/lib/types";

/**
 * A device page's device: the household's listed device, with the check and last-seen times its own
 * read (`GET /api/v1/devices/{mac}`) adds, read when the page opens and every `REFRESH_MS` while it
 * stays open. Until that read answers, or when it fails, the listed device as it is.
 */
export function useDeviceReading(store: Pick<HouseholdStore, "readDevice">, listed: Device | undefined, every = REFRESH_MS): Device | undefined {
  const mac = listed?.mac;
  const [read, setRead] = useState<Pick<Device, "mac" | "lastSeenAt" | "presenceCheckedAt"> | null>(null);
  useEffect(() => {
    if (!mac) return;
    let live = true;
    const load = () =>
      store.readDevice(mac).then(
        (device) => {
          if (live) setRead({ mac: device.mac, lastSeenAt: device.lastSeenAt, presenceCheckedAt: device.presenceCheckedAt });
        },
        () => undefined,
      );
    void load();
    const timer = setInterval(load, every);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [store, mac, every]);
  return withDeviceTimes(listed, read);
}
