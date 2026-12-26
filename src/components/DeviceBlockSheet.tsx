"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useAppData } from "@/components/AppDataProvider";
import { PauseSheetView, useRecentCustomPause } from "@/components/PauseSheet";
import { useWords } from "@/i18n/WordsProvider";
import type { ErrorNotice } from "@/lib/api-client";
import { deviceHeaderActions } from "@/lib/device-actions";
import { applyDeviceSheet, deviceSheet, runDeviceHeaderAction } from "@/lib/device-block-writes";
import type { GroupPauseSheetTarget } from "@/lib/group-pause-sheet";
import type { Device, Group } from "@/lib/types";
import { runDeviceAction, type DeviceBlock } from "@/ui/DeviceBlockButton";

/** One device's block, unblock or single-rule sheet: its group's sheet, for this device alone (`deviceSheet`). */
function DeviceBlockSheet({
  device,
  group,
  target,
  timezone,
  attempt,
  onClose,
}: {
  device: Device;
  group: Group;
  target: GroupPauseSheetTarget;
  timezone: string;
  /** Sends the choice, keeping why it failed (`useDeviceBlock`). */
  attempt: (write: () => Promise<unknown>) => Promise<void>;
  onClose: () => void;
}) {
  const words = useWords();
  const { store, rules } = useAppData();
  const [recent, remember] = useRecentCustomPause();
  const sheet = deviceSheet(device, group, rules, target, timezone, new Date(), recent, words);
  return (
    <PauseSheetView
      title={sheet.title}
      body={sheet.body}
      confirm={sheet.confirm}
      choices={sheet.choices}
      recent={recent}
      // Resolved when it is tapped, so a sheet left open never sends an end already passed.
      custom={(choice) => sheet.custom(choice, new Date())}
      onPick={(option) => attempt(() => applyDeviceSheet(store.mutate, device, group, target, option.request, timezone, undefined, words))}
      onCustom={remember}
      onClose={onClose}
    />
  );
}

/**
 * Blocks and unblocks single devices from a page: `block` for the shared rows and device detail, the
 * open `sheet` to draw beside them, and `unblock`, a blocked device's own Unblock, for its group's card.
 * `failed` is why the last of its writes failed, as the toast says it, until the next is sent: for a
 * pop-up, whose scrim is over the toast.
 */
export function useDeviceBlock(timezone: string): { block: DeviceBlock; sheet: ReactNode; unblock: (mac: string) => void; failed: ErrorNotice | null } {
  const words = useWords();
  const { devices, groups, rules, store, busy } = useAppData();
  const [open, setOpen] = useState<{ mac: string; target: GroupPauseSheetTarget } | null>(null);
  const acted = useRef<string | null>(null);
  const [failed, setFailed] = useState<ErrorNotice | null>(null);
  const attempt = useCallback(
    async (write: () => Promise<unknown>) => {
      setFailed(null);
      // The store answers undefined when the write failed, and keeps why.
      if ((await write()) !== undefined) return;
      const { error, errorLink } = store.getState();
      if (error) setFailed(errorLink ? { text: error, link: errorLink } : { text: error });
    },
    [store],
  );

  // A write disables the button that sent it, and may put another in its place, so focus would be left
  // on nothing: once it is over, and any sheet closed, it goes to the device's button as it is now.
  useEffect(() => {
    const mac = acted.current;
    if (busy || open || !mac) return;
    acted.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    buttonOf(mac, store.getState().devices.find((device) => device.mac === mac)?.groupId)?.focus();
  }, [busy, open, store]);

  const block = useMemo<DeviceBlock>(
    () => ({
      rules,
      enabled: !busy,
      onSheet: (device, target) => {
        acted.current = device.mac;
        setOpen({ mac: device.mac, target });
      },
      onRun: (device, run, rule) => {
        acted.current = device.mac;
        void attempt(() => runDeviceHeaderAction(store.mutate, device, run, rule?.id, rule?.name, undefined, words));
      },
    }),
    [rules, busy, store, attempt, words],
  );

  const groupOf = (device: Device | undefined) => groups.find((group) => group.id === device?.groupId);
  const unblock = (mac: string) => {
    const device = devices.find((item) => item.mac === mac);
    const group = groupOf(device);
    if (device && group) runDeviceAction(device, deviceHeaderActions(device, group, rules, timezone, new Date(), words).action, block);
  };

  // The device as it is now, since a write may have changed it after the sheet opened.
  const device = open ? devices.find((item) => item.mac === open.mac) : undefined;
  const group = groupOf(device);
  const sheet = open && device && group ? <DeviceBlockSheet device={device} group={group} target={open.target} timezone={timezone} attempt={attempt} onClose={() => setOpen(null)} /> : null;
  return { block, sheet, unblock, failed };
}

/** The device's button, its pop-up's over its row's, or its group's where the device has none (a group's card). */
function buttonOf(mac: string, groupId: string | null | undefined): HTMLElement | undefined {
  const last = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).at(-1);
  const own = last(`[data-testid="device-block-${mac}"]`)?.querySelector("button");
  return own ?? (groupId ? last(`[data-testid^="group-action-"][data-testid$="-${groupId}"]`) : undefined);
}
