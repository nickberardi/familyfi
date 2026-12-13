"use client";

import { StyleSheet, Text, View } from "react-native";

import { FAMILYFI_COMPUTER_COPY, deviceGroupLabel, deviceGroupOptions } from "@/lib/device-list";
import { assignDevice } from "@/lib/group-writes";
import { pairedAppCopy, pairedAppLocked, pairedAppMark } from "@/lib/paired-app";
import type { HouseholdStore } from "@/lib/household-store";
import type { Device, Group } from "@/lib/types";

import { useUI } from "./UIContext";

/**
 * The group a device belongs to, changed in place: Unassigned, a family group, or a things group.
 * The computer FamilyFi runs on belongs to FamilyFi and stays out of groups, so it shows that, locked.
 * A device running a person's paired app, in that person's group, shows the person, locked: an
 * administrator moves it through the row's ? (PairedAppDialog on the web).
 */
export function DeviceAssignControl({
  device,
  groups,
  mutate,
  disabled,
}: {
  device: Device;
  groups: Pick<Group, "id" | "name" | "kind">[];
  mutate: HouseholdStore["mutate"];
  disabled?: boolean;
}) {
  const ui = useUI();
  if (device.runsFamilyFi) {
    return (
      <View accessible accessibilityLabel={FAMILYFI_COMPUTER_COPY.ownerLabel} style={styles.owner} testID={`device-group-${device.mac}`}>
        <ui.Icon name="lock-simple" size={15} color={ui.color("locked")} />
        <Text numberOfLines={1} style={[styles.ownerText, { fontFamily: ui.font, color: ui.color("ink") }]}>
          {FAMILYFI_COMPUTER_COPY.owner}
        </Text>
      </View>
    );
  }
  const app = device.pairedApp;
  if (app?.person && pairedAppLocked(device)) {
    return (
      <View accessible accessibilityLabel={pairedAppCopy(app.clientType).ownerLabel(app.person, pairedAppMark({ clientType: app.clientType }))} style={styles.owner} testID={`device-group-${device.mac}`}>
        <ui.Icon name="lock-simple" size={15} color={ui.color("locked")} />
        <Text numberOfLines={1} style={[styles.ownerText, { fontFamily: ui.font, color: ui.color("ink") }]}>
          {app.person}
        </Text>
      </View>
    );
  }
  return (
    <ui.Select
      label={deviceGroupLabel(device)}
      value={device.groupId ?? ""}
      options={deviceGroupOptions(groups)}
      onChange={(next) => void assignDevice(mutate, device, next || null)}
      disabled={disabled}
      testID={`device-group-${device.mac}`}
    />
  );
}

const styles = StyleSheet.create({
  owner: { flexDirection: "row", alignItems: "center", gap: 6 },
  ownerText: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
});
