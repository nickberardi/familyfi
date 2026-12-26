"use client";

import { Image, type ImageSourcePropType, Platform, StyleSheet, Text, View } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import { tvPairCopy } from "@/lib/pair-device";
import { formatTvCode } from "@/lib/tv-code";
import { Marked, VALUE } from "./Marked";
import { paletteColor } from "./palette";
import { useLargeText } from "./use-large-text";
import { useUI } from "./UIContext";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/** The brand ground, whatever the appearance: the card is the TV's own screen in small. */
const CARD = {
  ground: paletteColor("light", "brand-deep"),
  ink: paletteColor("light", "brand-on-deep"),
  ink2: paletteColor("light", "brand-on-deep-2"),
  tile: paletteColor("light", "brand-setup-well"),
  tileLine: paletteColor("light", "brand-setup-track"),
};

/**
 * Pair a TV's check step (2026-12-19, Nick): the check number in four tiles on the brand navy, as the
 * TV shows it beside its code, with FamilyFi Me's child at the right and "Code K7M-2XP · Den TV" under
 * the tiles. Each app passes the child (`brand/kid-phone.svg` rendered in its own assets). The tiles
 * share the card's width up to 46 wide, so a narrow phone keeps them clear of the child; the digits
 * grow with the text size only to 1.2, so they never clip; at large text the child steps aside.
 */
export function TvCheckCard({ check, code, name, art }: { check: string; code: string; name: string; art: ImageSourcePropType }) {
  const ui = useUI();
  const copy = tvPairCopy(useWords());
  const large = useLargeText();
  return (
    <View style={styles.card} testID="pair-tv-check-card">
      <View style={styles.text}>
        <Text style={[styles.label, { fontFamily: ui.font }]}>{copy.checkNumber}</Text>
        <View style={styles.tiles} accessible accessibilityLabel={copy.checkNumberRead(check)}>
          {check.split("").map((digit, index) => (
            <View key={index} style={styles.tile}>
              <Text maxFontSizeMultiplier={DIGIT_GROWTH} style={[styles.digit, { fontFamily: ui.font }]}>
                {digit}
              </Text>
            </View>
          ))}
        </View>
        <Text style={[styles.line, { fontFamily: ui.font }]} testID="pair-tv-check-code">
          <Marked text={copy.checkCode(VALUE)} value={<Text style={styles.code}>{formatTvCode(code)}</Text>} /> · {name}
        </Text>
      </View>
      {large ? null : <Image source={art} style={styles.art} resizeMode="contain" accessibilityIgnoresInvertColors />}
    </View>
  );
}

/** How far the digits follow the person's text size: 32 grows to 38, which a 46 × 56 tile still holds. */
const DIGIT_GROWTH = 1.2;

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: CARD.ground,
    borderRadius: 16,
    overflow: "hidden",
    paddingLeft: 20,
    paddingTop: 20,
    minHeight: 154,
  },
  text: { flex: 1, minWidth: 0, gap: 12, paddingBottom: 20, paddingRight: 20 },
  label: { color: CARD.ink, opacity: 0.85, fontSize: 14, lineHeight: 20, fontWeight: "600" },
  tiles: { flexDirection: "row", gap: 7 },
  tile: {
    flexGrow: 1,
    flexBasis: 0,
    maxWidth: 46,
    aspectRatio: 46 / 56,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: CARD.tileLine,
    backgroundColor: CARD.tile,
    alignItems: "center",
    justifyContent: "center",
  },
  digit: { color: CARD.ink, fontSize: 32, lineHeight: 38, fontWeight: "700", fontVariant: ["tabular-nums"] },
  line: { color: CARD.ink2, fontSize: 14, lineHeight: 20 },
  code: { color: CARD.ink, fontFamily: MONO },
  // The child stands on the card's foot and runs off it, as on the TV.
  art: { width: 94, height: 150, marginRight: 8, marginTop: 12 },
});
