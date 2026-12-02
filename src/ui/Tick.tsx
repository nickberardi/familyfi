"use client";

import { StyleSheet, Text, View } from "react-native";

import { useUI } from "./UIContext";

/**
 * A tick box's look, shared by Checkup's leftover policies and Devices: accent fill and a white
 * check when on, a dash when only some of a list are (`mixed`), a hairline box when off. Its row,
 * or the control around it, is the checkbox.
 */
export function Tick({ on, mixed = false }: { on: boolean; mixed?: boolean }) {
  const ui = useUI();
  const filled = on || mixed;
  return (
    <View aria-hidden style={[styles.tick, filled ? { backgroundColor: ui.color("accent") } : { borderWidth: 1.5, borderColor: ui.color("line") }]}>
      {mixed ? (
        <View style={[styles.dash, { backgroundColor: ui.color("ink-on-fill") }]} />
      ) : on ? (
        <Text style={[styles.mark, { color: ui.color("ink-on-fill") }]}>✓</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tick: { width: 18, height: 18, borderRadius: 5, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  mark: { fontSize: 12, lineHeight: 14, fontWeight: "700" },
  dash: { width: 9, height: 2, borderRadius: 1 },
});
