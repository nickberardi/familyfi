"use client";

import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { apiErrorNotice, type ApiRequest, type ErrorNotice } from "@/lib/api-client";
import { deviceName } from "@/lib/device-assign";
import { choosePairedAppDevice } from "@/lib/device-writes";
import type { HouseholdStore } from "@/lib/household-store";
import { ME_CHOOSE_LOAD_COPY, meChooseCopy, meDeviceChoices } from "@/lib/paired-app";
import type { Device } from "@/lib/types";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { ErrorNote } from "./ErrorNote";
import { FormField } from "./FormField";
import { useUI } from "./UIContext";

type MePhone = { id: string; displayName: string; clientType: string; person?: { id: string; name: string } | null; networkMac?: string | null; revokedAt: string | null };

/**
 * Checkup's "Choose it on Devices" for FamilyFi Me that FamilyFi hasn't matched to a device: which
 * device on the network it runs on. Choosing one links the app to it, puts it in the child's group
 * when it is in none, and runs Checkup again so the finding clears.
 */
export function MeDeviceCard({
  pairedId,
  devices,
  now,
  request,
  mutate,
  reload,
  getError,
  disabled,
}: {
  pairedId: string;
  devices: Device[];
  now: Date;
  request: ApiRequest;
  mutate: HouseholdStore["mutate"];
  reload?: HouseholdStore["reload"];
  /** The household's error, and its link, after a write that did not land. */
  getError?: () => ErrorNotice | null;
  disabled?: boolean;
}) {
  const ui = useUI();
  const [phone, setPhone] = useState<MePhone | null>(null);
  const [picked, setPicked] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ErrorNotice | null>(null);
  const [linked, setLinked] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<ErrorNotice | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Another link can arrive while Devices stays open: start again for the app it names.
  const [shownId, setShownId] = useState(pairedId);
  if (pairedId !== shownId) {
    setShownId(pairedId);
    setPhone(null);
    setLinked(null);
    setFailure(null);
    setLoadFailure(null);
  }

  useEffect(() => {
    let live = true;
    request<{ device: MePhone }>(`/api/v1/paired/devices/${encodeURIComponent(pairedId)}`)
      .then(({ device }) => {
        if (live) setPhone(device);
      })
      .catch((caught: unknown) => {
        if (live) setLoadFailure(apiErrorNotice(caught, ME_CHOOSE_LOAD_COPY.failed));
      });
    return () => {
      live = false;
    };
  }, [request, pairedId, attempt]);

  const person = phone?.person;
  const choices = person ? meDeviceChoices(devices, person.id, now) : [];
  const value = choices.some((device) => device.mac === picked) ? picked : (choices[0]?.mac ?? "");
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 21 };
  const frame = [styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("accent-line") }];
  // The link was followed, so the page says it is reading the app, or why it couldn't.
  if (!phone && loadFailure) {
    return (
      <Alert
        tone="danger"
        role="alert"
        action={{
          label: ME_CHOOSE_LOAD_COPY.tryAgain,
          onPress: () => {
            setLoadFailure(null);
            setAttempt((count) => count + 1);
          },
          testID: "me-device-retry",
        }}
        testID="me-device-load-failed"
      >
        {loadFailure.text}
      </Alert>
    );
  }
  if (!phone) {
    return (
      <View style={frame} testID="me-device-loading">
        <Text role="status" style={[text, { color: ui.color("muted") }]}>
          {ME_CHOOSE_LOAD_COPY.loading}
        </Text>
      </View>
    );
  }
  // Nothing to choose for another kind of app, or one revoked.
  if (!person || phone.clientType !== "me" || phone.revokedAt) return null;
  const copy = meChooseCopy(phone.displayName, person.name);

  // Chosen here, or matched already (FamilyFi saw it, or the list reloaded after choosing) and in the child's group: say so.
  // FamilyFi may also match it while the card is open (FamilyFi Me checked in at home): Devices then marks it.
  const matched =
    (phone.networkMac ? devices.find((device) => device.mac === phone.networkMac) : undefined) ?? devices.find((device) => device.pairedApp?.id === pairedId);
  // One matched in another group is Checkup's other finding: nothing to choose here. One whose device
  // FamilyFi has since forgotten is chosen again.
  if (!linked && matched && matched.groupId !== person.id) return null;
  const done = linked ?? (matched ? deviceName(matched) : null);
  if (done) {
    return (
      <Alert tone="success" role="status" testID="me-device-linked">
        {copy.done(done)}
      </Alert>
    );
  }

  async function save() {
    const device = choices.find((item) => item.mac === value);
    if (!device) return;
    setSaving(true);
    setFailure(null);
    const saved = await choosePairedAppDevice(mutate, pairedId, device.mac);
    if (saved === undefined) {
      setSaving(false);
      setFailure(getError?.() ?? { text: copy.failed });
      return;
    }
    // The device may have moved into the child's group, and Devices marks it; Checkup follows.
    await reload?.();
    void request("/api/v1/checkup/run", { method: "POST" }).catch(() => undefined);
    setSaving(false);
    setLinked(deviceName(device));
  }

  return (
    <View
      role="region"
      aria-label={copy.title}
      style={frame}
      testID="me-device-choose"
    >
      <Text style={[text, styles.title, { color: ui.color("ink") }]}>{copy.title}</Text>
      <Text style={[text, { color: ui.color("muted") }]}>{choices.length ? copy.body : copy.none}</Text>
      {choices.length ? (
        <View style={styles.form}>
          <FormField label={copy.label}>
            <ui.Select
              label={copy.label}
              value={value}
              options={choices.map((device) => ({ value: device.mac, label: `${deviceName(device)}${device.ip ? ` · ${device.ip}` : ""}` }))}
              onChange={setPicked}
              variant="field"
              testID="me-device-select"
            />
          </FormField>
          <View style={Platform.OS === "web" ? styles.webAction : undefined}>
            <Button size={Platform.OS === "web" ? "md" : "lg"} label={saving ? copy.saving : copy.save(choices.find((device) => device.mac === value)?.groupId === person.id)} onPress={() => void save()} busy={saving} disabled={disabled || saving || !value} testID="me-device-save" />
          </View>
        </View>
      ) : null}
      {failure ? <ErrorNote notice={failure} testID="me-device-error" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, gap: 8, paddingHorizontal: 18, paddingVertical: 14 },
  title: { fontWeight: "600" },
  form: { gap: 12, marginTop: 4 },
  webAction: { alignSelf: "flex-start" },
});
