"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { deviceName } from "@/lib/device-assign";
import { devicesCopy } from "@/lib/device-list";
import type { Device } from "@/lib/types";

import { Button } from "./Button";
import { ErrorNote } from "./ErrorNote";
import { useUI } from "./UIContext";

/** The longest name FamilyFi keeps (the server's `DEVICE_NAME_MAX`). */
const MAX = 64;

/**
 * A device's own name in FamilyFi, on its page: a field holding the name it goes by, Save name once it
 * differs, and a muted note with UniFi's name, which FamilyFi never changes. An empty field goes back
 * to UniFi's name.
 */
export function DeviceNameCard({
  device,
  onRename,
  disabled,
  compact = false,
}: {
  device: Pick<Device, "mac" | "hostname" | "name">;
  onRename: (name: string) => Promise<unknown>;
  disabled?: boolean;
  /** The web's device modal: no card of its own. */
  compact?: boolean;
}) {
  const words = useWords();
  const copy = devicesCopy(words);
  const ui = useUI();
  const current = device.name ?? device.hostname ?? "";
  const [draft, setDraft] = useState(current);
  // The name changed elsewhere (another client, or a save): the field follows while it isn't being edited.
  const [shown, setShown] = useState(current);
  if (current !== shown) {
    setShown(current);
    setDraft(current);
  }
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const changed =
    draft.trim() !== current.trim() && !(draft.trim() === "" && !device.name);
  const save = async () => {
    if (!changed || saving) return;
    setSaving(true);
    setFailed(false);
    const submitted = draft;
    let ok = false;
    try {
      // The store answers undefined when the write failed.
      ok = (await onRename(submitted)) !== undefined;
    } catch {
      ok = false;
    } finally {
      // A failed save rolls the name back, and the field with it: the typed name comes back to try again.
      if (!ok) setDraft(submitted);
      setFailed(!ok);
      setSaving(false);
    }
  };
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  return (
    <View
      role="region"
      aria-label={copy.nameLabel}
      style={[
        compact
          ? styles.compact
          : [
              styles.card,
              {
                backgroundColor: ui.color("card"),
                borderColor: ui.color("hairline-card"),
              },
            ],
      ]}
      testID="device-name"
    >
      <Text
        role="heading"
        aria-level={3}
        style={[text, styles.title, { color: ui.color("ink") }]}
      >
        {copy.nameLabel}
      </Text>
      <View style={styles.row}>
        <View style={styles.field}>
          <ui.TextField
            label={words.t("devices.nameFor", { device: deviceName(device, words) })}
            value={draft}
            onChange={setDraft}
            placeholder={device.hostname ?? deviceName({ hostname: null }, words)}
            maxLength={MAX}
            onSubmit={() => void save()}
            disabled={disabled || saving}
            testID="device-name-field"
          />
        </View>
        <Button
          label={saving ? copy.nameSaving : copy.nameSave}
          size={Platform.OS === "web" ? "md" : "lg"}
          disabled={disabled || !changed}
          busy={saving}
          onPress={() => void save()}
          testID="device-name-save"
        />
      </View>
      {failed ? (
        <ErrorNote
          notice={{ text: copy.nameFailed }}
          style={styles.note}
          testID="device-name-error"
        />
      ) : null}
      <Text style={[text, styles.note, { color: ui.color("muted") }]}>
        {copy.nameNote(device.hostname)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  compact: {},
  title: { fontWeight: "600", marginBottom: 8 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
  },
  field: { flexGrow: 1, flexBasis: 220, minWidth: 0 },
  note: { marginTop: 8 },
});
