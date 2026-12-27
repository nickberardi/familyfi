/**
 * The marks a card and a group detail carry below the internet zone: a 34px circle per category or
 * app rule, with its label and its state word beneath, per the Card System. Each mark opens its own
 * sheet; Pause, Resume and Allow stay with all internet alone, in the zone above, so a category
 * control never reads as a device-wide one.
 */
import { isEnglish } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { CategorySlotState } from "@/lib/category-marks";
import { MARK_ROW_GAP, MARK_WIDTH, moreMarkLabels } from "@/lib/category-marks";
import { categoryMarkLabel, categoryMarkStyle, categoryMarkWord, type CategoryMarkState } from "@/lib/upstream";
import { CURATED_SLOT_ICONS } from "@/lib/rules";

import { tokenOf, useUI } from "./UIContext";

/** A small section heading between rows of marks. */
export function SectionLabel({ children }: { children: string }) {
  const ui = useUI();
  return (
    <Text style={{ fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600", color: ui.color("ink-2") }}>
      {children}
    </Text>
  );
}

/** The colours a mark state paints, from the shared display logic's CSS variables. */
export function useMarkColors(state: CategoryMarkState) {
  const ui = useUI();
  const { fill, ink } = categoryMarkStyle(state);
  return { fill: ui.color(tokenOf(fill)), ink: ui.color(tokenOf(ink)) };
}

/**
 * A space between a mark's lines of text, on the web, where they are separate elements: without it
 * the page's text runs them together ("SocialOpen"), so assistive tech cannot match what it shows
 * to the mark's name. Zero-size, so it never moves the centred words.
 */
export function MarkTextBreak() {
  return Platform.OS === "web" ? <Text style={styles.break}> </Text> : null;
}

/** A 34px mark with its label and state word beneath. */
export function MarkButton({
  label,
  state,
  onPress,
  testID,
  children,
}: {
  label: string;
  state: CategoryMarkState;
  onPress: () => void;
  testID?: string;
  /** The glyph, drawn in `useMarkColors(state).ink`. */
  children: ReactNode;
}) {
  const words = useWords();
  const ui = useUI();
  const { fill } = useMarkColors(state);
  const word = categoryMarkWord(state, words);
  const small = { fontFamily: ui.font, color: ui.color("ink-2"), textAlign: "center" as const };
  return (
    <Pressable role="button" aria-label={categoryMarkLabel(label, state, words)} onPress={onPress} testID={testID} style={[styles.mark, Platform.OS === "web" && !isEnglish(words) && styles.markWide]}>
      <View style={[styles.circle, { backgroundColor: fill }]}>{children}</View>
      {/* Wraps across words in the 52px column, at most two lines; a longer rule name ends in an
          ellipsis, and the button's name keeps it whole. */}
      <Text numberOfLines={2} style={[small, styles.label]}>
        {label}
        <MarkTextBreak />
      </Text>
      {/* Always rendered, even when wordless, and at the foot of the row's tallest mark, so the state
          words of a row keep one baseline when a label takes two lines. */}
      <Text style={[small, styles.word]}>{word || " "}</Text>
    </Pressable>
  );
}

/** A category's glyph: its DPI slot's mark, its seeded icon, or its monogram. */
export function CategoryMarkGlyph({ item, size, color }: { item: CategorySlotState; size: number; color: string }) {
  const ui = useUI();
  if (item.slot) return <ui.Icon name={CURATED_SLOT_ICONS[item.slot.slot]} size={size} color={color} />;
  if (item.icon) return <ui.Icon name={item.icon} size={size} color={color} />;
  return <Text style={{ fontFamily: ui.font, fontSize: 9, lineHeight: 13.5, fontWeight: "700", color }}>{item.monogram}</Text>;
}

/** A category's mark, with its glyph in the state's ink. */
export function CategoryMark({ item, onPress, testID }: { item: CategorySlotState; onPress: () => void; testID?: string }) {
  const { ink } = useMarkColors(item.state);
  return (
    <MarkButton label={item.label} state={item.state} onPress={onPress} testID={testID}>
      <CategoryMarkGlyph item={item} size={15} color={ink} />
    </MarkButton>
  );
}

/** An app rule's mark: its short monogram. */
export function AppMark({ label, glyph, state, onPress }: { label: string; glyph: string; state: CategoryMarkState; onPress: () => void }) {
  const ui = useUI();
  const { ink } = useMarkColors(state);
  return (
    <MarkButton label={label} state={state} onPress={onPress}>
      <Text style={{ fontFamily: ui.font, fontSize: 9, lineHeight: 13.5, fontWeight: "700", color: ink }}>{glyph}</Text>
    </MarkButton>
  );
}

/** "More" (or "Fewer") at the end of a row of marks. */
export function MoreMark({ more, total, hidden, onPress }: { more: boolean; total: number; hidden: number; onPress: () => void }) {
  const ui = useUI();
  const copy = moreMarkLabels(more, total, hidden, useWords());
  const accent = ui.color("accent");
  return (
    <Pressable role="button" aria-label={copy.accessibilityLabel} onPress={onPress} style={styles.mark}>
      <View style={[styles.circle, styles.dashed, { borderColor: ui.color("control-line") }]}>
        <Text style={{ fontFamily: ui.font, fontSize: 10, lineHeight: 15, fontWeight: "700", color: accent }}>
          {copy.badge}
          <MarkTextBreak />
        </Text>
      </View>
      <Text style={{ fontFamily: ui.font, fontSize: 10, lineHeight: 15, color: accent }}>{copy.word}</Text>
      <Text style={styles.word}> </Text>
    </Pressable>
  );
}

/** "Add" at the end of a group's app marks: blocks another app for it. */
export function AddAppMark({ onPress, disabled = false }: { onPress: () => void; disabled?: boolean }) {
  const { t } = useWords();
  const ui = useUI();
  const accent = ui.color("accent");
  return (
    <Pressable role="button" aria-label={t("rules.markAddApp")} aria-disabled={disabled} disabled={disabled} onPress={onPress} style={styles.mark} testID="add-app-mark">
      <View style={[styles.circle, styles.addDashed, { borderColor: ui.color("control-line") }]}>
        <Text style={{ fontFamily: ui.font, fontSize: 16, lineHeight: 16, fontWeight: "300", color: accent }}>+</Text>
      </View>
      <Text style={{ fontFamily: ui.font, fontSize: 10, lineHeight: 12.5, fontWeight: "600", textAlign: "center", color: accent }}>{t("rules.markAdd")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  mark: { width: MARK_WIDTH, alignItems: "center", gap: 4 },
  // Takes in half the gap on either side, so a longer language's word ("Glücksspiel") stays inside the button; nothing moves.
  markWide: { width: MARK_WIDTH + MARK_ROW_GAP, marginHorizontal: -MARK_ROW_GAP / 2 },
  circle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  dashed: { borderWidth: 1, borderStyle: "dashed" },
  addDashed: { borderWidth: 1.5, borderStyle: "dashed" },
  // Lines wrap at the column; on the web a single word a little longer runs into the gap beside it.
  label: { fontSize: 10, lineHeight: 15, ...(Platform.OS === "web" ? ({ minWidth: "min-content", maxWidth: MARK_WIDTH } as object) : null) },
  word: { fontSize: 9, lineHeight: 13.5, marginTop: "auto" },
  break: { fontSize: 0, lineHeight: 0 },
});
