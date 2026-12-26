"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { addInternetPreset } from "@/lib/group-writes";
import type { HouseholdStore } from "@/lib/household-store";
import { internetRulePresets } from "@/lib/rules";
import type { Group } from "@/lib/types";

import { PRESS_OPACITY, useUI } from "./UIContext";

/**
 * For a child or teen with no internet rule, one tap to a common no-internet schedule. Shared by
 * every client, under the group's schedule on its page, above "+ Add a rule", which opens the
 * rule editor for anything else; nothing for a group with no presets.
 */
export function InternetPresets({
  group,
  mutate,
  disabled = false,
}: {
  group: Group;
  mutate: HouseholdStore["mutate"];
  /** True while the household is stale or a write is in flight, so nothing is sent. */
  disabled?: boolean;
}) {
  const words = useWords();
  const ui = useUI();
  const presets = internetRulePresets(group, words);
  if (!presets.length) return null;
  const accent = ui.color("accent");
  const label = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600" as const, color: accent };
  const chip = [styles.chip, { borderColor: ui.color("accent-line"), backgroundColor: ui.color("card") }];
  return (
    <View style={styles.presets}>
      {presets.map((preset) => (
        <Pressable
          key={preset.id}
          role="button"
          aria-disabled={disabled}
          disabled={disabled}
          onPress={() => void addInternetPreset(mutate, group, preset, words)}
          testID={`internet-preset-${preset.id}-${group.id}`}
          style={({ pressed }) => [chip, disabled && { opacity: 0.4 }, pressed && !disabled && { opacity: PRESS_OPACITY }]}
        >
          <ui.Icon name="plus" size={12} color={accent} />
          <Text style={label}>{preset.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  presets: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
});
