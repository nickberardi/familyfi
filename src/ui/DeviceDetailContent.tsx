"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Platform, StyleSheet, Text, View } from "react-native";

import type { ErrorNotice } from "@/lib/api-client";
import { knownDeviceName } from "@/lib/device-assign";
import { deviceStatus } from "@/lib/device-actions";
import { deviceDetail, groupHref, presenceTone, type DeviceDetailRow } from "@/lib/device-detail";
import { groupDetailColor } from "@/lib/group-actions";
import type { Device, Group } from "@/lib/types";

import { blockable, DeviceBlockButton, type DeviceBlock } from "./DeviceBlockButton";
import { DeviceMark } from "./DeviceMark";
import { DeviceNameCard } from "./DeviceNameCard";
import { ErrorNote } from "./ErrorNote";
import { StatusBadge } from "./StatusBadge";
import { tokenOf, useUI } from "./UIContext";
import { useWide } from "./use-wide";
import { useLargeText } from "./use-large-text";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * A device's detail: its presence at a glance, then its Device and Connection sections, side by side when wide.
 * `compact` is the web's device modal: the modal's title carries the name, and the sections drop their cards.
 */
export function DeviceDetailContent({
  device,
  group,
  networks,
  timezone,
  now,
  compact = false,
  named = true,
  onRename,
  disabled,
  block,
  blockFailed = null,
}: {
  device: Device;
  group: Group | null | undefined;
  networks: { id: string; name: string; vlanId: number }[];
  timezone: string;
  now: Date;
  compact?: boolean;
  /** Draws the device's name over its status; false where the page header already names it. */
  named?: boolean;
  /** Names the device in FamilyFi; given, the page offers its Name field. */
  onRename?: (name: string) => Promise<unknown>;
  /** While a write is under way. */
  disabled?: boolean;
  /** Blocks and unblocks the device on its own; given, its state and button show under its presence. */
  block?: DeviceBlock;
  /** Why the last block or unblock failed, for a pop-up, whose scrim is over the toast that says it on a page. */
  blockFailed?: ErrorNotice | null;
}) {
  const words = useWords();
  const ui = useUI();
  const wide = useWide();
  const detail = deviceDetail(device, group, networks, timezone, now, words);
  const tone = presenceTone(detail.presence);
  const card = { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") };
  const pill = (
    <View style={[styles.pill, compact && styles.compactPill, { backgroundColor: ui.color(tone.fill) }]} testID="device-presence">
      <View aria-hidden style={[styles.dot, { backgroundColor: ui.color(tone.ink) }]} />
      <Text style={[styles.pillText, { fontFamily: ui.font, color: ui.color(tone.ink) }]}>{detail.status}</Text>
    </View>
  );
  return (
    <View style={styles.stack} testID="device-detail">
      {compact ? (
        <View style={styles.compactHeader}>
          <DeviceMark hostname={knownDeviceName(device)} size="detail" />
          <View style={styles.compactWords}>
            {pill}
            {detail.summary ? <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("muted") }]}>{detail.summary}</Text> : null}
          </View>
        </View>
      ) : (
        <View style={[styles.header, card]}>
          <DeviceMark hostname={knownDeviceName(device)} size="detail" />
          <View style={styles.headerWords}>
            <View style={styles.titleRow}>
              {named ? (
                <Text role="heading" aria-level={2} style={[styles.name, { fontFamily: ui.font, color: ui.color("ink") }]}>
                  {detail.name}
                </Text>
              ) : null}
              {pill}
            </View>
            {detail.summary ? <Text style={[styles.body, styles.summary, { fontFamily: ui.font, color: ui.color("muted") }]}>{detail.summary}</Text> : null}
          </View>
        </View>
      )}
      {block && blockable(device, group) ? <Internet device={device} group={group} block={block} timezone={timezone} now={now} compact={compact} failed={blockFailed} /> : null}
      {onRename ? <DeviceNameCard device={device} onRename={onRename} disabled={disabled} compact={compact} /> : null}
      <View style={wide ? (compact ? styles.compactColumns : styles.columns) : styles.stack}>
        {detail.sections.map((section) => (
          <View
            key={section.title}
            role="region"
            aria-label={section.title}
            style={[compact ? styles.compactSection : [styles.section, card], wide && styles.column]}
          >
            <Text
              role="heading"
              aria-level={3}
              style={[styles.body, compact ? styles.compactSectionTitle : styles.sectionTitle, { fontFamily: ui.font, color: ui.color("ink") }]}
            >
              {section.title}
            </Text>
            {section.rows.map((row) => (
              <Row key={row.label} row={row} compact={compact} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

/** What blocks the device now, how it compares with the rest of its group, and its button. Not blocked, the group's own line stands without a badge. */
function Internet({
  device,
  group,
  block,
  timezone,
  now,
  compact,
  failed,
}: {
  device: Device;
  group: Group;
  block: DeviceBlock;
  timezone: string;
  now: Date;
  compact: boolean;
  failed: ErrorNotice | null;
}) {
  const ui = useUI();
  const words = useWords();
  const large = useLargeText();
  const status = deviceStatus(device, group, block.rules, timezone, now, words);
  return (
    <View
      role="region"
      aria-label={words.t("devices.detailInternet")}
      style={[styles.internet, compact ? null : [styles.internetCard, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]]}
    >
      <View style={large ? styles.internetStacked : styles.internetRow}>
        <View style={large ? styles.internetWordsStacked : styles.internetWords}>
          <View style={styles.internetState}>
            {status.badge ? <StatusBadge badge={status.badge} testID={`device-badge-${device.mac}`} /> : null}
            {status.detail ? <Text style={[styles.body, { fontFamily: ui.font, color: ui.color(tokenOf(groupDetailColor(status.change))) }]}>{status.detail}</Text> : null}
          </View>
          <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink-3") }]}>{status.note}</Text>
        </View>
        <DeviceBlockButton device={device} group={group} block={block} timezone={timezone} now={now} align={large ? "left" : "right"} />
      </View>
      {failed ? <ErrorNote notice={failed} testID="device-block-error" /> : null}
    </View>
  );
}

function Row({ row, compact }: { row: DeviceDetailRow; compact: boolean }) {
  const ui = useUI();
  // In the modal's narrower columns an address keeps to one line.
  const keepWhole = compact && row.mono;
  const value = [styles.body, styles.value, keepWhole && styles.whole, { fontFamily: row.mono ? MONO : ui.font, color: ui.color(row.group ? "accent" : "ink") }];
  return (
    <View style={[styles.row, compact && styles.compactRow, { borderTopColor: ui.color("hairline") }]}>
      <Text style={[styles.body, styles.label, { fontFamily: ui.font, color: ui.color("muted") }]}>{row.label}</Text>
      {row.group ? (
        <ui.Link href={groupHref(row.group)}>
          <Text style={value}>{row.value}</Text>
        </ui.Link>
      ) : (
        <Text style={value} selectable={row.mono}>
          {row.value}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  columns: { flexDirection: "row", alignItems: "flex-start", gap: 16 },
  column: { flex: 1, minWidth: 0 },
  header: { flexDirection: "row", alignItems: "center", gap: 16, borderRadius: 12, borderWidth: 1, padding: 18 },
  headerWords: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  name: { fontSize: 21, lineHeight: 25, fontWeight: "600", letterSpacing: -0.5 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  body: { fontSize: 14, lineHeight: 20 },
  summary: { marginTop: 4 },
  // Over the cards below it, which its open dropdown hangs onto.
  internet: { gap: 8, zIndex: 1 },
  internetRow: { flexDirection: "row", alignItems: "center", gap: 12, zIndex: 1 },
  // Under the words at large text, which beside the button would break mid-word.
  internetWordsStacked: { gap: 2 },
  internetStacked: { gap: 8, zIndex: 1 },
  internetCard: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 14 },
  internetWords: { flex: 1, minWidth: 0, gap: 2 },
  internetState: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 2 },
  section: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 18, overflow: "hidden" },
  sectionTitle: { paddingVertical: 14, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 16, minHeight: 44, borderTopWidth: 1, paddingVertical: 11 },
  label: { flexShrink: 0 },
  compactHeader: { flexDirection: "row", alignItems: "center", gap: 14 },
  compactWords: { flex: 1, minWidth: 0, alignItems: "flex-start", gap: 4 },
  compactPill: { paddingVertical: 0 },
  compactColumns: { flexDirection: "row", alignItems: "flex-start", gap: 20 },
  compactSection: { minWidth: 0 },
  compactSectionTitle: { marginBottom: 4, fontWeight: "600" },
  whole: { flexShrink: 0 },
  compactRow: { minHeight: 0, gap: 10, paddingVertical: 6 },
  value: { flexShrink: 1, minWidth: 0, textAlign: "right" },
});
