"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { Button } from "./Button";
import type { AskAction } from "./CardActions";
import { useUI } from "./UIContext";
import { Unbroken } from "./Unbroken";
import { useLargeText } from "./use-large-text";

/**
 * A waiting ask from FamilyFi Me on a group's card, open or closed: a tinted strip across the card
 * under its header, with what was asked, when, and Answer, which opens the answer sheet. Clients
 * whose card has its own padding pass `style` to run it edge to edge.
 */
export function AskStrip({ ask, style }: { ask: AskAction; style?: StyleProp<ViewStyle> }) {
  const { t } = useWords();
  const ui = useUI();
  const largeText = useLargeText();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 } as const;
  return (
    <View style={[styles.strip, largeText && styles.stripStacked, { backgroundColor: ui.color("accent-wash"), borderColor: ui.color("line") }, style]}>
      <View style={[styles.stripLine, largeText && styles.stripLineStacked, largeText && styles.stripLineTop]}>
        <View aria-hidden style={styles.stripIcon}>
          <ui.Icon name="hand-waving" size={17} color={ui.color("accent")} />
        </View>
        <Text testID={ask.lineTestID} style={[text, styles.stripText, largeText && styles.stripLineStacked, { color: ui.color("ink") }]}>
          <Text style={{ fontWeight: "600" }}>{ask.label}</Text>
          <Text style={{ color: ui.color("ink-2") }}>
            {" "}
            <Unbroken whole>{`· ${ask.at}`}</Unbroken>
          </Text>
        </Text>
      </View>
      <Button label={t("groups.askAnswer")} size="md" onPress={ask.onPress} disabled={ask.disabled} accessibilityLabel={t("groups.askAnswerTo", { ask: ask.label })} testID={ask.testID} style={TOUCH} />
    </View>
  );
}

/** On a phone a button is 44pt tall to touch; the strip's padding leaves room for it. */
const TOUCH = Platform.OS === "web" ? undefined : { minHeight: 44 };

const styles = StyleSheet.create({
  strip: { flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: 1, borderBottomWidth: 1, paddingHorizontal: 16, paddingVertical: 10, marginBottom: 12 },
  stripStacked: { flexDirection: "column", alignItems: "stretch" },
  stripLine: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  // Stacked, the line takes its own height: flex 1 in a column of no set height draws it at none.
  stripLineStacked: { flex: 0, flexShrink: 1 },
  // Stacked words run to several lines; the hand sits by the first.
  stripLineTop: { alignItems: "flex-start" },
  stripIcon: { flexShrink: 0 },
  stripText: { flex: 1, minWidth: 0 },
});
