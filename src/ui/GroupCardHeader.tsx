"use client";

import { useWords } from "@/i18n/WordsProvider";
import { StyleSheet, Text, View } from "react-native";

import { deviceStatus } from "@/lib/device-actions";
import { cardNoteLine } from "@/lib/display";
import { groupDetailColor, groupStatusParts } from "@/lib/group-actions";
import { groupMonogram, personMonogram } from "@/lib/internet-zone";
import type { InternetWindow } from "@/lib/rule-windows";
import type { Rule } from "@/lib/rules";
import type { Device, Group } from "@/lib/types";

import { StatusBadge } from "./StatusBadge";
import { tokenOf, useUI } from "./UIContext";
import { Unbroken } from "./Unbroken";
import { useWide } from "./use-wide";

/**
 * A group card's identity, shared by every client: a things group's monogram tile, the name with
 * its Online, Limited, Unblocked or Blocked badge, the line saying why (`groupStatusParts`, grey unless someone blocked
 * or unblocked it), and the note line. The card
 * around it (open or closed, marks, actions) belongs to the caller. A stacked card shows a person's
 * monogram too (`mark`), and its note in the card's body instead (`note={false}`).
 */
/** How far a card's words sit past its monogram tile: the 44 pt tile and the 12 pt gap. */
export const GROUP_TILE_INSET = 44 + 12;

export function GroupCardHeader({
  group,
  rules,
  windows,
  timezone,
  now,
  note = true,
  mark = false,
  devices,
}: {
  group: Group;
  rules: Rule[];
  windows: InternetWindow[];
  timezone: string;
  now: Date;
  /** The note line under the state. */
  note?: boolean;
  /** A person's monogram as well as a things group's. */
  mark?: boolean;
  /** The household's, to count the group's devices that differ from it in the note. */
  devices?: Device[];
}) {
  const words = useWords();
  const ui = useUI();
  const status = groupStatusParts(group, rules, timezone, now, words);
  const body = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const wide = useWide();

  return (
    <View style={styles.row}>
      {group.kind === "things" || mark ? <GroupMark group={group} /> : null}
      <View style={styles.words}>
        <View style={styles.title}>
          {/* The web's md breakpoint: 17 pt names on wide screens, 19 pt on phones. */}
          <Text
            style={{
              fontFamily: ui.font,
              fontSize: wide ? 17 : 19,
              lineHeight: wide ? 25.5 : 28.5,
              fontWeight: "600",
              // The web's tracking-tight, -0.025em.
              letterSpacing: wide ? -0.425 : -0.475,
              color: ui.color("ink"),
            }}
          >
            {group.name}
          </Text>
          <StatusBadge badge={status.badge} testID={`group-badge-${group.id}`} />
        </View>
        {status.detail ? <Text style={[body, styles.detail, { color: ui.color(tokenOf(groupDetailColor(status.change))) }]}>{status.detail}</Text> : null}
        {note ? <Text style={[body, { marginTop: 2, color: ui.color("ink-3") }]}><Unbroken>{cardNoteLine(group, windows, devices, now, (device) => deviceStatus(device, group, rules, timezone, now, words).badge, words)}</Unbroken></Text> : null}
      </View>
    </View>
  );
}

/**
 * A group's mark: a person's monogram on the person wash in a circle, a things group's on the mark
 * fill in a rounded square (corners at 25%). 44 is the card's size, 32 the compact step of the
 * density ladder, used by a list of groups to choose from (the phone's Watch page).
 */
export function GroupMark({ group, size = TILE }: { group: Pick<Group, "kind" | "monogram" | "name">; size?: 44 | 32 }) {
  const ui = useUI();
  const person = group.kind === "family";
  const monogram = person ? personMonogram(group) : groupMonogram(group);
  return (
    <View
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: person ? size / 2 : size / 4, backgroundColor: ui.color(person ? "person-fill" : "mark") },
      ]}
      aria-hidden
    >
      <Text
        maxFontSizeMultiplier={1.2}
        numberOfLines={1}
        // A four-letter monogram ("GAME") fits the compact 32 on one line, never wrapping or cut.
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={
          person
            ? { fontFamily: ui.font, fontWeight: "600", color: ui.color("person-ink"), fontSize: monogram.length > 2 ? 12 : size === TILE ? 17 : 14 }
            : { fontFamily: ui.font, fontWeight: "700", letterSpacing: size === TILE ? 0.35 : 0, color: ui.color("ink-on-fill"), fontSize: monogram.length > 2 ? (size === TILE ? 12 : 10) : 14 }
        }
      >
        {monogram}
      </Text>
    </View>
  );
}

const TILE = 44;

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: GROUP_TILE_INSET - TILE, flex: 1 },
  tile: { alignItems: "center", justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  title: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 2 },
  detail: { marginTop: 2 },
});
