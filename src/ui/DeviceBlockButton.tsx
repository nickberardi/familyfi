"use client";

import { useEffect } from "react";
import { View } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import { deviceHeaderActions } from "@/lib/device-actions";
import { deviceName } from "@/lib/device-assign";
import type { GroupActionSpec, GroupMenuItem } from "@/lib/group-actions";
import type { GroupPauseSheetTarget } from "@/lib/group-pause-sheet";
import type { Rule } from "@/lib/rules";
import type { Device, Group } from "@/lib/types";

import { CardButton, CardMenuButton, type ZoneAction } from "./CardActions";

/**
 * What blocks and unblocks one device from a list of devices or its own page. A client that leaves it
 * out shows neither the device's button nor its badge.
 */
export type DeviceBlock = {
  rules: Rule[];
  /** False while the view is stale or a write for the device's group is under way, when a tap would be dropped. */
  enabled: boolean;
  /** Opens one of the device's sheets (`deviceSheet`). */
  onSheet: (device: Device, target: GroupPauseSheetTarget) => void;
  /** Acts at once (`runDeviceHeaderAction`): ends its own block or its unblock, or puts back one `rule` lifted for it. */
  onRun: (device: Device, run: "unblockNow" | "resume" | "resumeRule", rule?: { id: string; name: string }) => void;
};

/** Whether a device can be blocked on its own: it is in the group, and is not the computer FamilyFi runs on. */
export function blockable(device: Device, group: Group | null | undefined): group is Group {
  return Boolean(group) && device.groupId === group!.id && !device.runsFamilyFi;
}

/** What a tap on the device's button, or on More time in its dropdown, does. */
export function runDeviceAction(device: Device, { run, ruleId, name = "" }: GroupActionSpec, { onSheet, onRun }: Pick<DeviceBlock, "onSheet" | "onRun">) {
  switch (run) {
    case "block":
      return onSheet(device, { kind: "block", mode: "pause" });
    case "moreBlock":
      return onSheet(device, { kind: "block", mode: "extend" });
    case "unblock":
      return onSheet(device, { kind: "unblock", mode: "pause" });
    case "moreUnblock":
      return onSheet(device, { kind: "unblock", mode: "extend" });
    case "unblockNow":
    case "resume":
      return onRun(device, run);
    case "resumeRule":
      return ruleId ? onRun(device, run, { id: ruleId, name }) : undefined;
    case "pauseRule":
    case "moreRule":
      return ruleId ? onSheet(device, { kind: "rule", ruleIds: [ruleId], name, mode: run === "moreRule" ? "extend" : "pause", wording: "unblock" }) : undefined;
  }
}

function runDeviceMenuItem(device: Device, item: GroupMenuItem, { onSheet, onRun }: DeviceBlock) {
  if (item.run === "blockInternet") return onSheet(device, { kind: "block", mode: "pause" });
  if (item.run === "pause") return onSheet(device, { kind: "rule", ruleIds: item.ruleIds, name: item.name, mode: "pause", wording: "unblock" });
  const [id] = item.ruleIds;
  if (item.run === "resume" && id) onRun(device, "resumeRule", { id, name: item.name });
}

/**
 * One device's Block, Unblock or Resume, with its dropdown when it has more to choose: the group card's
 * button (`CardMenuButton`), acting on this device alone (`deviceHeaderActions`). Its name holds the two
 * together for assistive technology, since a list has one of these on every row.
 */
export function DeviceBlockButton({
  device,
  group,
  block,
  timezone,
  now,
  align = "right",
  onOpenChange,
}: {
  device: Device;
  group: Group;
  block: DeviceBlock;
  timezone: string;
  now: Date;
  align?: "left" | "right";
  /** Its dropdown opened or closed, so a row can rise over the rows below it. */
  onOpenChange?: (open: boolean) => void;
}) {
  const words = useWords();
  const name = deviceName(device, words);
  const header = deviceHeaderActions(device, group, block.rules, timezone, now, words);
  const asAction = (spec: GroupActionSpec): ZoneAction => ({
    label: spec.label,
    strong: true,
    disabled: !block.enabled,
    onPress: () => runDeviceAction(device, spec, block),
    testID: `device-action-${spec.run}-${device.mac}`,
  });
  const menu = [
    ...(header.more ? [asAction(header.more)] : []),
    ...header.menu.map(
      (item): ZoneAction => ({
        label: item.label,
        disabled: !block.enabled,
        onPress: () => runDeviceMenuItem(device, item, block),
        testID: `device-menu-${[item.run, ...item.ruleIds].join("-")}-${device.mac}`,
      }),
    ),
  ];
  // A refresh can leave it nothing more to choose while its dropdown is open, which then goes without saying so.
  const empty = menu.length === 0;
  useEffect(() => {
    if (empty) onOpenChange?.(false);
  }, [empty, onOpenChange]);
  return (
    <View role="group" aria-label={name} testID={`device-block-${device.mac}`} style={{ alignItems: align === "right" ? "flex-end" : "flex-start" }}>
      {!empty ? (
        <CardMenuButton action={asAction(header.action)} menu={menu} menuLabel={words.t("groups.cardMore", { name })} align={align} onOpenChange={onOpenChange} />
      ) : (
        <CardButton action={asAction(header.action)} />
      )}
    </View>
  );
}
