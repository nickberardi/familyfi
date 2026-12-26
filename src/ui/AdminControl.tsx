"use client";

import { StyleSheet, Text, View } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import { settingsCopy } from "@/lib/settings-copy";

import { useUI } from "./UIContext";

/**
 * Whether an adult is an admin, as the platform's switch with its word beside it: a native switch
 * shows only its state. Turning it on for an adult with no login starts one.
 */
export function AdminControl({
  name,
  on,
  onPress,
  disabled,
  testID,
}: {
  name: string;
  on: boolean;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const words = useWords();
  const { admin } = settingsCopy(words);
  const ui = useUI();
  return (
    <View style={styles.row}>
      <ui.Toggle
        label={words.t("settings.adminFor", { name })}
        on={on}
        onToggle={onPress}
        onLabel={admin}
        offLabel={admin}
        disabled={disabled}
        testID={testID}
      />
      {/* The switch carries the accessible name, so the word is not read twice. */}
      <Text
        importantForAccessibility="no"
        accessibilityElementsHidden
        style={[
          {
            fontFamily: ui.font,
            fontSize: 14,
            lineHeight: 20,
            color: ui.color(disabled ? "disabled" : "ink"),
          },
          styles.word,
        ]}
      >
        {admin}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 },
  word: { fontWeight: "600" },
});
