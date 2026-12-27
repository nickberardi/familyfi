"use client";

import { isEnglish, linkParts } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { SYNC_STATS, syncCopy, syncLogRows, syncLogWhoLine, syncProblem, syncStat } from "@/lib/sync-copy";
import type { SyncStatus } from "@/lib/types";

import { SyncTiles } from "./SyncTiles";
import { useLargeText } from "./use-large-text";
import { PRESS_OPACITY, tokenOf, useUI } from "./UIContext";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/** The log's width from which Who has its own column; narrower, it is a line under the action. */
const WHO_COLUMN_AT = 560;

/**
 * The Sync page below its header: why sync stopped and what to do when it could not reach the
 * gateway, the four tiles (policies FamilyFi owns, admin policies touched, failing, last change),
 * the log of current issues and changes, and what FamilyFi never touches. `onReconcile`, when
 * given, offers Try again now on that problem.
 */
export function SyncContent({
  sync,
  timezone,
  now,
  onReconcile,
  busy = false,
}: {
  sync: SyncStatus | null;
  timezone: string;
  now?: Date;
  onReconcile?: () => void;
  busy?: boolean;
}) {
  const words = useWords();
  const COPY = syncCopy(words);
  const ownership = linkParts(COPY.ownership);
  const ui = useUI();
  const text = (size: number, lineHeight: number, token: string) => ({ fontFamily: ui.font, fontSize: size, lineHeight, color: ui.color(token) });
  const card = { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") };
  const rows = syncLogRows(sync, timezone, words);
  // Until the log has measured itself: the window's width natively, so a phone starts without the
  // column, and wide on the web, whose server render has no window (as UpdateContent starts).
  const screen = useWindowDimensions();
  const [logWidth, setLogWidth] = useState<number | null>(null);
  // At large text the column would squeeze the action, so the line takes its place at any width.
  const large = useLargeText();
  const whoColumn = !large && (logWidth ?? (Platform.OS === "web" ? WHO_COLUMN_AT : screen.width)) >= WHO_COLUMN_AT;
  // A longer language's "Fehlgeschlagen" needs a wider Result, and in a narrow log the action takes the line under it.
  const longer = !isEnglish(words);
  const actionUnder = longer && !whoColumn;
  const whenColumn = actionUnder ? styles.action : styles.when;
  const resultColumn = [styles.result, longer && styles.resultWide];
  const problem = syncProblem(sync, words);

  return (
    <View style={styles.stack} testID="sync-content">
      {problem ? (
        <View
          role="alert"
          style={[styles.card, styles.problem, { backgroundColor: ui.color("danger-tint"), borderColor: ui.color("hairline-card") }]}
          testID="sync-problem"
        >
          <Text style={[text(16, 22, "danger"), styles.bold]}>{problem.title}</Text>
          <Text style={text(14, 20, "ink")}>{problem.message}</Text>
          {problem.detail ? <Text style={[text(14, 20, "muted"), { fontFamily: MONO }]}>{problem.detail}</Text> : null}
          <Text style={text(14, 20, "ink")}>{problem.fix}</Text>
          {onReconcile ? (
            <Pressable
              role="button"
              aria-disabled={busy}
              disabled={busy}
              onPress={onReconcile}
              testID="sync-problem-retry"
              style={({ pressed }) => [styles.retry, { backgroundColor: ui.color("accent-fill") }, busy && { opacity: 0.4 }, pressed && !busy && { opacity: PRESS_OPACITY }]}
            >
              <Text style={[text(14, 20, "accent"), styles.bold]}>{busy ? COPY.tryingAgain : COPY.tryAgain}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <SyncTiles>
        {(Object.keys(SYNC_STATS) as (keyof typeof SYNC_STATS)[]).map((key) => {
          const stat = syncStat(key, sync, now, words);
          return (
            <View key={key} style={[styles.card, styles.tile, card]} testID={`sync-stat-${SYNC_STATS[key]}`}>
              <Text style={[text(14, 20, "muted"), styles.statLabel]}>{stat.label}</Text>
              <Text style={[text(26, 39, tokenOf(stat.ink)), styles.statValue]}>{stat.value}</Text>
              <Text style={[text(14, 20, "muted"), styles.statNote]}>{stat.note}</Text>
            </View>
          );
        })}
      </SyncTiles>

      <View style={[styles.card, styles.log, card]} testID="sync-log" onLayout={(event) => setLogWidth(event.nativeEvent.layout.width)}>
        <View style={[styles.row, styles.head, { backgroundColor: ui.color("field-soft") }]}>
          <Text style={[text(14, 20, "muted"), whenColumn, styles.bold]}>{COPY.when}</Text>
          {actionUnder ? null : <Text style={[text(14, 20, "muted"), styles.action, styles.bold]}>{COPY.action}</Text>}
          {whoColumn ? <Text style={[text(14, 20, "muted"), styles.who, styles.bold]}>{COPY.who}</Text> : null}
          <Text style={[text(14, 20, "muted"), resultColumn, styles.bold]}>{COPY.result}</Text>
        </View>
        {rows.length === 0 ? (
          <Text style={[text(14, 20, "muted"), styles.empty]}>{COPY.empty}</Text>
        ) : (
          rows.map((row) => {
            const action = (
              <View style={actionUnder ? styles.actionLine : styles.action}>
                <Text style={text(14, 20, "ink")}>{row.action}</Text>
                {row.detail ? (
                  <Text style={[text(14, 20, tokenOf(row.detailInk)), styles.detail, row.detailMono && { fontFamily: MONO }]}>{row.detail}</Text>
                ) : null}
              </View>
            );
            return (
            <View key={row.key} style={[styles.entry, { borderTopColor: ui.color("hairline") }]} testID={`sync-row-${row.key}`}>
              <View style={[styles.row, styles.entryRow]}>
              <Text style={[text(14, 20, "muted"), whenColumn]}>{row.when}</Text>
              {actionUnder ? null : action}
              {whoColumn ? (
                <View style={styles.who} testID={`sync-who-${row.key}`}>
                  {row.who ? <Text style={text(14, 20, "ink")}>{row.who}</Text> : null}
                  {row.whoDevice ? <Text style={[text(14, 20, "muted"), styles.detail]}>{row.whoDevice}</Text> : null}
                </View>
              ) : null}
              <Text style={[text(14, 20, tokenOf(row.resultInk)), resultColumn, styles.bold]}>{row.result}</Text>
              </View>
              {actionUnder ? action : null}
              {!whoColumn && row.who ? (
                <Text style={[text(14, 20, "muted"), styles.whoLine]} testID={`sync-who-${row.key}`}>
                  {syncLogWhoLine(row, words)}
                </Text>
              ) : null}
            </View>
            );
          })
        )}
      </View>

      <Text style={[text(14, 20, "muted"), styles.card, styles.note, card]}>
        {ownership.before}
        <Text style={{ fontFamily: MONO }}>{ownership.link}</Text>
        {ownership.after}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  card: { borderRadius: 12, borderWidth: 1 },
  problem: { gap: 8, paddingHorizontal: 18, paddingVertical: 16 },
  retry: { alignSelf: "flex-start", marginTop: 4, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  tile: { flexGrow: 1, flexBasis: 200, minWidth: 0, paddingHorizontal: 18, paddingVertical: 16 },
  statLabel: { fontWeight: "600" },
  statValue: { marginTop: 6, fontWeight: "700", letterSpacing: -0.65 },
  statNote: { marginTop: 2 },
  log: { overflow: "hidden" },
  row: { flexDirection: "row", gap: 14, paddingHorizontal: 18 },
  head: { alignItems: "center", paddingVertical: 10 },
  entry: { paddingVertical: 12, borderTopWidth: 1 },
  entryRow: { alignItems: "flex-start" },
  // Under the whole row where the log is too narrow for a Who column, so it never squeezes the action.
  whoLine: { marginTop: 4, paddingHorizontal: 18 },
  // The web's grid columns minmax(92px, 128px) and minmax(80px, 96px): their widest unless the row is narrow.
  when: { flexBasis: 128, flexGrow: 0, flexShrink: 1, minWidth: 92 },
  action: { flex: 1, minWidth: 0 },
  actionLine: { marginTop: 4, paddingHorizontal: 18 },
  // Grows to fit "Siri and Shortcuts on" a device's name on one line where the log is wide.
  who: { flexBasis: 200, flexGrow: 1, flexShrink: 1, minWidth: 120, maxWidth: 320 },
  result: { flexBasis: 96, flexGrow: 0, flexShrink: 1, minWidth: 80, textAlign: "right" },
  resultWide: { flexBasis: 128, minWidth: 128 },
  bold: { fontWeight: "600" },
  detail: { marginTop: 2 },
  empty: { paddingHorizontal: 18, paddingVertical: 16 },
  // The web's 78ch at 14px.
  note: { maxWidth: 600, paddingHorizontal: 18, paddingVertical: 14 },
});
