"use client";

import type { Words } from "@/i18n/words";
import { useWords } from "@/i18n/WordsProvider";
import { Platform, StyleSheet, Text, View } from "react-native";

import { deviceStatus, type DeviceStatus } from "@/lib/device-actions";
import { deviceName, knownDeviceName } from "@/lib/device-assign";
import { deviceHref } from "@/lib/device-detail";
import { deviceKindLabel } from "@/lib/display";
import { groupBadge, groupDetailColor } from "@/lib/group-actions";
import { groupDetailCopy, rulesNeedDevice } from "@/lib/group-form";
import type { Device, Group } from "@/lib/types";

import { blockable, DeviceBlockButton, type DeviceBlock } from "./DeviceBlockButton";
import { DeviceMark } from "./DeviceMark";
import { StatusBadge } from "./StatusBadge";
import { tokenOf, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * The group's devices as the web lists them on a phone: type, name, then kind and MAC, each row
 * opening the device. With `block`, a row also says what blocks the device and has its button. The
 * web's wide-screen Address and Hardware columns live in its `.web.tsx`.
 */
export function GroupDevicesCard({
  group,
  members,
  timezone,
  now,
  block,
}: {
  group: Group;
  members: Device[];
  timezone: string;
  now: Date;
  block?: DeviceBlock;
}) {
  const ui = useUI();
  // At large text the heading and "Assign devices" stack, and a row's MAC takes its own line.
  const large = useLargeText();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const accent = { fontWeight: "600" as const, color: ui.color("accent") };
  const words = useWords();
  const copy = groupDetailCopy(words);
  const assignHref = `/devices?assign=${group.id}`;
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]} testID="group-devices">
      <View style={[styles.head, large && styles.headStacked, { borderBottomColor: ui.color("hairline-card") }]}>
        <Text role="heading" aria-level={2} style={[text, styles.title, !large && styles.titleBeside, { color: ui.color("ink") }]}>
          {copy.devices[group.kind]}
        </Text>
        <ui.Link href={assignHref}>
          <View style={styles.touch}>
            <Text style={[text, accent]}>{copy.assignDevices}</Text>
          </View>
        </ui.Link>
      </View>
      {members.length === 0 ? (
        rulesNeedDevice(group) ? (
          // One link for the whole sentence, so it reads as one and is tall enough to touch; a link can't sit inside text here.
          <ui.Link href={assignHref}>
            <View style={[styles.empty, styles.touch]}>
              <Text style={[text, { color: ui.color("muted") }]}>
                {copy.noDevices} {copy.rulesNeedDevice.before}<Text style={accent}>{copy.rulesNeedDevice.link}</Text>
                {copy.rulesNeedDevice.after}
              </Text>
            </View>
          </ui.Link>
        ) : (
          <View style={styles.empty}>
            <Text style={[text, { color: ui.color("muted") }]}>{copy.noDevices}</Text>
          </View>
        )
      ) : (
        members.map((device, index) => (
          // The heading row draws the first hairline.
          <View key={device.mac} style={index > 0 && [styles.rowEdge, { borderTopColor: ui.color("hairline") }]}>
            <DeviceRow device={device} group={group} timezone={timezone} now={now} block={block} />
          </View>
        ))
      )}
    </View>
  );
}

/** One device: the link that opens it, and under its words its button, never inside that link. */
function DeviceRow({ device, group, timezone, now, block }: { device: Device; group: Group; timezone: string; now: Date; block?: DeviceBlock }) {
  const ui = useUI();
  const words = useWords();
  const large = useLargeText();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const own = block && blockable(device, group) ? block : null;
  const status = own ? deviceStatus(device, group, own.rules, timezone, now, words) : null;
  return (
    <>
      <ui.Link href={deviceHref(device, group.id)} label={linkLabel(device, status, words)} testID={`group-device-${device.mac}`}>
        <View style={[styles.row, own && styles.rowOverButton]}>
          <View style={styles.mark}>
            <DeviceMark hostname={knownDeviceName(device)} />
          </View>
          <View style={styles.words}>
            {/* Every line wraps rather than cut off, so a long name and the MAC stay whole at large text. */}
            <View style={styles.name}>
              <Text style={[text, styles.nameText, { color: ui.color("ink") }]}>{deviceName(device, words)}</Text>
              {status?.badge ? <StatusBadge badge={status.badge} testID={`device-badge-${device.mac}`} /> : null}
            </View>
            {/* Not blocked, a row says nothing: its group's line is above the list, and on the device's page. */}
            {status?.badge && status.detail ? <Text style={[text, { color: ui.color(tokenOf(groupDetailColor(status.change))) }]}>{status.detail}</Text> : null}
            {large ? (
              <>
                <Text style={[text, { color: ui.color("muted") }]}>{deviceKindLabel(knownDeviceName(device), words)}</Text>
                <Text style={[text, { color: ui.color("muted"), fontFamily: MONO }]}>{device.mac.toUpperCase()}</Text>
              </>
            ) : (
              <Text style={[text, { color: ui.color("muted") }]}>
                {deviceKindLabel(knownDeviceName(device), words)}
                <Text style={{ fontFamily: MONO }}> · {device.mac.toUpperCase()}</Text>
              </Text>
            )}
          </View>
          <View aria-hidden>
            <ui.Icon name="caret-right" size={14} color={ui.color("chevron")} />
          </View>
        </View>
      </ui.Link>
      {own ? (
        <View style={styles.button}>
          <DeviceBlockButton device={device} group={group} block={own} timezone={timezone} now={now} align="left" />
        </View>
      ) : null}
    </>
  );
}

/** The link's name covers the words inside it, so it says the badge and line too. */
function linkLabel(device: Device, status: DeviceStatus | null, words: Words): string {
  const state = status?.badge ? [groupBadge(status.badge, words).label, status.detail].filter(Boolean).join(", ") : "";
  return [words.t("devices.detailsFor", { device: deviceName(device, words) }), ...(state ? [state] : [])].join(". ");
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 4, borderBottomWidth: 1 },
  headStacked: { flexDirection: "column", alignItems: "flex-start", gap: 0, paddingTop: 12 },
  title: { fontWeight: "600" },
  titleBeside: { flex: 1 },
  empty: { paddingHorizontal: 18, paddingVertical: 16 },
  touch: { minHeight: 44, justifyContent: "center" },
  rowEdge: { borderTopWidth: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 18, paddingVertical: 10 },
  rowOverButton: { paddingBottom: 8 },
  // Beside the name, as the web's stacked row, however many lines are under it.
  mark: { alignSelf: "flex-start" },
  words: { flex: 1, minWidth: 0 },
  name: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 2 },
  nameText: { flexShrink: 1 },
  // Lined up with the name, past the 28px mark and its gap.
  button: { alignItems: "flex-start", paddingLeft: 18 + 28 + 10, paddingRight: 18, paddingBottom: 12 },
});
