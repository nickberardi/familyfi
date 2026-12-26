"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { deviceName, knownDeviceName } from "@/lib/device-assign";
import { deviceBulkCopy, deviceJoinedLine, type DeviceSuggestion } from "@/lib/device-list";

import { Button } from "./Button";
import { DeviceMark } from "./DeviceMark";
import { Tick } from "./Tick";
import { PRESS_OPACITY, useUI } from "./UIContext";

/**
 * A group the Unassigned devices look like they belong to, by name: "Looks like Emma’s · 3 devices",
 * each device ticked, Not now, and one button that puts the ticked ones in the group. Nothing moves
 * until it is pressed.
 */
export function DeviceSuggestionCard({
  suggestion,
  now,
  disabled,
  onPut,
  onDismiss,
}: {
  suggestion: DeviceSuggestion;
  now: Date;
  disabled?: boolean;
  onPut: (macs: string[]) => void;
  onDismiss: () => void;
}) {
  const words = useWords();
  const copy = deviceBulkCopy(words);
  const ui = useUI();
  const { group, devices } = suggestion;
  const [unticked, setUnticked] = useState<string[]>([]);
  const ticked = devices.filter((device) => !unticked.includes(device.mac));
  const toggle = (mac: string) => setUnticked((list) => (list.includes(mac) ? list.filter((item) => item !== mac) : [...list, mac]));
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const phone = Platform.OS !== "web";
  return (
    <View
      role="region"
      aria-label={copy.suggestionTitle(group, devices.length)}
      style={[styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("accent-line") }]}
      testID={`device-suggestion-${group.id}`}
    >
      <View style={[styles.head, { backgroundColor: ui.color("accent-wash"), borderBottomColor: ui.color("hairline") }]}>
        <View style={styles.headWords}>
          <Text style={[text, styles.title, { color: ui.color("ink") }]}>{copy.suggestionTitle(group, devices.length)}</Text>
          <Text style={[text, { color: ui.color("muted") }]}>{copy.suggestionBody(group, devices.length)}</Text>
        </View>
        {phone ? null : (
          <View style={styles.actions}>
            <Button kind="quiet" size="md" label={copy.suggestionNot} onPress={onDismiss} disabled={disabled} testID={`device-suggestion-dismiss-${group.id}`} />
            <Button
              size="md"
              label={copy.put(ticked.length, group)}
              onPress={() => onPut(ticked.map((device) => device.mac))}
              disabled={disabled || ticked.length === 0}
              testID={`device-suggestion-put-${group.id}`}
            />
          </View>
        )}
      </View>
      {devices.map((device, index) => {
        const on = !unticked.includes(device.mac);
        const line = deviceJoinedLine(device, now, words);
        return (
          <Pressable
            key={device.mac}
            role="checkbox"
            aria-checked={on}
            aria-label={copy.checkLabel(deviceName(device, words))}
            disabled={disabled}
            onPress={() => toggle(device.mac)}
            testID={`device-suggestion-device-${device.mac}`}
            style={({ pressed }) => [styles.row, index > 0 && { borderTopWidth: 1, borderTopColor: ui.color("hairline") }, pressed && { opacity: PRESS_OPACITY }]}
          >
            <Tick on={on} />
            <DeviceMark hostname={knownDeviceName(device)} />
            <View style={styles.words}>
              {/* Names wrap: the word the suggestion is built on must stay readable at large text. */}
              <Text style={[text, { color: ui.color("ink") }]}>
                {deviceName(device, words)}
              </Text>
              {line ? (
                <Text style={[text, { color: ui.color("muted") }]}>
                  {line}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
      {phone ? (
        <View style={[styles.phoneActions, { borderTopColor: ui.color("hairline") }]}>
          {/* Primary right-most, as everywhere: Not now first, Put filling the rest of the row. */}
          <Button kind="quiet" label={copy.suggestionNot} onPress={onDismiss} disabled={disabled} testID={`device-suggestion-dismiss-${group.id}`} />
          <Button
            label={copy.put(ticked.length, group)}
            onPress={() => onPut(ticked.map((device) => device.mac))}
            disabled={disabled || ticked.length === 0}
            grow
            testID={`device-suggestion-put-${group.id}`}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  head: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1 },
  words: { flex: 1, minWidth: 0 },
  // Wide enough for the title on one line; narrower, the buttons wrap under it.
  headWords: { flexGrow: 1, flexShrink: 1, flexBasis: 260, minWidth: 0 },
  title: { fontWeight: "600" },
  actions: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, paddingHorizontal: 18, paddingVertical: 8 },
  phoneActions: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderTopWidth: 1 },
});
