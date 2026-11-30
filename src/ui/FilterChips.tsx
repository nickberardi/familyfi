"use client";

import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { PRESS_OPACITY, useUI } from "./UIContext";

export type FilterChip = { id: string | null; label: string };

/**
 * A row of filter chips, one picked, the first (`id: null`) showing everything: the Rules page's
 * groups, and a paired devices list's people and access. With `hrefOf` each chip is a link to the
 * narrowed page; with `onSelect` it narrows in place.
 */
export function FilterChips({
  label,
  chips,
  selected,
  hrefOf,
  onSelect,
  testID,
}: {
  /** The row's name for screen readers, e.g. "Show rules for". */
  label: string;
  chips: readonly FilterChip[];
  selected: string | null;
  hrefOf?: (id: string | null) => string;
  onSelect?: (id: string | null) => void;
  /** Each chip's is `<testID>-<id or "all">`. */
  testID: string;
}) {
  const ui = useUI();
  const face = (on: boolean, text: string) => (
    <Text
      style={[
        styles.chip,
        {
          fontFamily: ui.font,
          backgroundColor: ui.color(on ? "accent-fill" : "card"),
          color: ui.color(on ? "accent-hover" : "ink"),
          borderColor: ui.color(on ? "accent-line" : "hairline-card"),
        },
      ]}
    >
      {text}
    </Text>
  );
  return (
    <View role={hrefOf ? "navigation" : "group"} aria-label={label} style={styles.chips}>
      {chips.map((chip) => {
        const on = selected === chip.id;
        const id = `${testID}-${chip.id ?? "all"}`;
        return hrefOf ? (
          <ui.Link key={chip.id ?? "all"} href={hrefOf(chip.id)} current={on} testID={id}>
            {face(on, chip.label)}
          </ui.Link>
        ) : (
          <Pressable key={chip.id ?? "all"} role="button" aria-pressed={on} onPress={() => onSelect?.(chip.id)} testID={id} hitSlop={TOUCH_SLOP} style={({ pressed }) => [styles.press, pressed && { opacity: PRESS_OPACITY }]}>
            {face(on, chip.label)}
          </Pressable>
        );
      })}
    </View>
  );
}

// 33 tall; a phone reaches 44 to touch.
const TOUCH_SLOP = Platform.OS === "web" ? undefined : { top: 6, bottom: 6 };

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  // The focus ring follows the pill.
  press: { borderRadius: 999 },
  chip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6, fontSize: 14, lineHeight: 21, fontWeight: "600", overflow: "hidden" },
});
