"use client";

import { StyleSheet, Text, View } from "react-native";

import { useUI } from "./UIContext";

/** A tick box's look, as Checkup's leftover policies draw it: accent fill and a white check when on, a hairline box when off. Its row is the checkbox. */
export function Tick({ on }: { on: boolean }) {
  const ui = useUI();
  return (
    <View aria-hidden style={[styles.tick, on ? { backgroundColor: ui.color("accent") } : { borderWidth: 1.5, borderColor: ui.color("line") }]}>
      {on ? <Text style={[styles.mark, { color: ui.color("ink-on-fill") }]}>✓</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tick: { width: 18, height: 18, borderRadius: 5, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  mark: { fontSize: 12, lineHeight: 14, fontWeight: "700" },
});
