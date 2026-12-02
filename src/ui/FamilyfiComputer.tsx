"use client";

import { Pressable, StyleSheet, Text, View } from "react-native";

import { FAMILYFI_COMPUTER_COPY as COPY } from "@/lib/device-list";

import { useUI } from "./UIContext";

/** On the computer FamilyFi runs on, under its name: it runs FamilyFi. */
export function FamilyfiComputerMark() {
  const ui = useUI();
  return (
    <View style={[styles.mark, { backgroundColor: ui.color("accent-fill") }]} testID="familyfi-computer-mark">
      <ui.Icon name="shield-check" size={13} color={ui.color("accent-hover")} />
      <Text style={[styles.markLabel, { fontFamily: ui.font, color: ui.color("accent-hover") }]}>{COPY.tag}</Text>
    </View>
  );
}

/**
 * Above the Devices list, once, after FamilyFi found the computer it runs on: which one, the group
 * it took it out of, and why it stays online. Got it puts it away; Check it's the right one asks.
 */
export function FamilyfiComputerNotice({
  name,
  movedFromGroup,
  onDismiss,
  onCheck,
  disabled,
}: {
  name: string;
  movedFromGroup?: string;
  onDismiss: () => void;
  onCheck: () => void;
  disabled?: boolean;
}) {
  const ui = useUI();
  const action = [styles.action, { fontFamily: ui.font, color: ui.color("accent") }];
  return (
    <View role="status" style={[styles.notice, { backgroundColor: ui.color("accent-wash"), borderColor: ui.color("accent-line") }]} testID="familyfi-computer-notice">
      <ui.Icon name="shield-check" size={18} color={ui.color("accent")} />
      <View style={styles.noticeText}>
        <Text style={[styles.title, { fontFamily: ui.font, color: ui.color("ink") }]}>{COPY.noticeTitle}</Text>
        <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{COPY.noticeBody(name, movedFromGroup)}</Text>
        <View style={styles.actions}>
          <Pressable role="button" onPress={onDismiss} disabled={disabled} testID="familyfi-computer-got-it">
            <Text style={action}>{COPY.gotIt}</Text>
          </Pressable>
          <Pressable role="button" onPress={onCheck} disabled={disabled} testID="familyfi-computer-check">
            <Text style={action}>{COPY.check}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 4, borderRadius: 999, paddingHorizontal: 8, marginTop: 2 },
  markLabel: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  notice: { flexDirection: "row", alignItems: "flex-start", gap: 12, borderRadius: 12, borderWidth: 1, paddingVertical: 14, paddingHorizontal: 16 },
  noticeText: { flex: 1, gap: 4 },
  title: { fontSize: 14, lineHeight: 21, fontWeight: "600" },
  body: { fontSize: 14, lineHeight: 21 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 18, marginTop: 4 },
  action: { fontSize: 14, lineHeight: 21, fontWeight: "600" },
});
