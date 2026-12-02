"use client";

import { StyleSheet, Text, View } from "react-native";

import { FAMILYFI_COMPUTER_COPY as COPY } from "@/lib/device-list";

import { Alert } from "./Alert";
import { useUI } from "./UIContext";

/** On the computer FamilyFi runs on, under its name: it runs FamilyFi. A mark like "Private", not a control. */
export function FamilyfiComputerMark() {
  const ui = useUI();
  return (
    <View style={styles.mark} testID="familyfi-computer-mark">
      <ui.Icon name="shield-check" size={14} color={ui.color("ink-2")} />
      <Text style={[styles.markLabel, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{COPY.tag}</Text>
    </View>
  );
}

/**
 * Above the Devices list, once, after FamilyFi found the computer it runs on: which one, the group
 * it took it out of, and why it stays online. Its one action asks whether it is the right one.
 */
export function FamilyfiComputerNotice({ name, movedFromGroup, onCheck }: { name: string; movedFromGroup?: string; onCheck: () => void }) {
  return (
    <Alert tone="info" role="status" title={COPY.noticeTitle} action={{ label: COPY.check, onPress: onCheck, testID: "familyfi-computer-check" }} testID="familyfi-computer-notice">
      {COPY.noticeBody(name, movedFromGroup)}
    </Alert>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 4 },
  markLabel: { fontSize: 14, lineHeight: 20 },
});
