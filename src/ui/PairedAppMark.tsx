"use client";

import { useWords } from "@/i18n/WordsProvider";
import { StyleSheet, Text, View } from "react-native";

import { pairedAppIcon, pairedAppMark } from "@/lib/paired-app";
import type { Device } from "@/lib/types";

import { useUI } from "./UIContext";

/** Under a device's name: the paired app it runs, and who for. A mark like "Runs FamilyFi", not a control. */
export function PairedAppMark({ app }: { app: NonNullable<Device["pairedApp"]> }) {
  const words = useWords();
  const ui = useUI();
  return (
    <View style={styles.mark} testID="paired-app-mark">
      <ui.Icon name={pairedAppIcon(app)} size={14} color={ui.color("ink-2")} />
      <Text style={[styles.markLabel, { fontFamily: ui.font, color: ui.color("ink-2") }]}>
        {pairedAppMark(app, words)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 4, flexShrink: 1 },
  markLabel: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
});
