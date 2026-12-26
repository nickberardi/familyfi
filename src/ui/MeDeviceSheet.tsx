"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import {
  apiErrorNotice,
  type ApiRequest,
  type ErrorNotice,
} from "@/lib/api-client";
import { deviceName } from "@/lib/device-assign";
import { devicesCopy, matchesDeviceSearch } from "@/lib/device-list";
import { presenceSummary } from "@/lib/device-presence";
import { choosePairedAppDevice } from "@/lib/device-writes";
import type { HouseholdStore } from "@/lib/household-store";
import {
  meChooseCopy,
  meChooseLoadCopy,
  meDeviceChoices,
} from "@/lib/paired-app";
import type { Device } from "@/lib/types";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { DeviceMark } from "./DeviceMark";
import { DialogFooter, DialogHeader } from "./DialogParts";
import { PRESS_OPACITY, useUI } from "./UIContext";

type MePhone = {
  id: string;
  displayName: string;
  clientType: string;
  person?: { id: string; name: string } | null;
  networkMac?: string | null;
  revokedAt: string | null;
};

/** Past this many devices a search sits above the list, as in "Which computer runs FamilyFi?". */
const SEARCH_FROM = 8;

/** The heading's id, for the web dialog that names itself by it. */
export const ME_DEVICE_TITLE_ID = "me-device-title";

/**
 * Checkup's "Choose it on Devices" for FamilyFi Me that FamilyFi hasn't matched to a device: a sheet
 * over Devices asking which device on the network it runs on. It lists the devices in the child's
 * group and in no group, on or off, each with its state. Choosing one links the app to it, puts it in
 * the child's group when it is in none, and runs Checkup again so the finding clears. Every client
 * draws it inside its own sheet, which `onClose` closes.
 */
export function MeDeviceSheet({
  pairedId,
  devices,
  now,
  timezone,
  request,
  mutate,
  reload,
  getError,
  disabled,
  onClose,
}: {
  pairedId: string;
  devices: Device[];
  now: Date;
  timezone: string;
  request: ApiRequest;
  mutate: HouseholdStore["mutate"];
  reload?: HouseholdStore["reload"];
  /** The household's error, and its link, after a write that did not land. */
  getError?: () => ErrorNotice | null;
  disabled?: boolean;
  onClose: () => void;
}) {
  const words = useWords();
  const loadCopy = meChooseLoadCopy(words);
  const ui = useUI();
  const [phone, setPhone] = useState<MePhone | null>(null);
  const [picked, setPicked] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ErrorNotice | null>(null);
  const [linked, setLinked] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<ErrorNotice | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  // A long list scrolls inside the sheet, so the question above and the buttons below stay in view.
  const { height } = useWindowDimensions();
  const listHeight = Math.min(360, height * 0.45);

  useEffect(() => {
    let live = true;
    request<{ device: MePhone }>(
      `/api/v1/paired/devices/${encodeURIComponent(pairedId)}`,
    )
      .then(({ device }) => {
        if (live) setPhone(device);
      })
      .catch((caught: unknown) => {
        if (live)
          setLoadFailure(apiErrorNotice(caught, words.t("connect.meChooseLoadFailed")));
      });
    return () => {
      live = false;
    };
  }, [request, pairedId, attempt, words]);

  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  // Backing out while the app loads is Cancel; a sheet that ends on what it found closes with a primary Done.
  const closeOnly = () => (
    <DialogFooter
      onCancel={onClose}
      cancelTestID="me-device-close"
      actions={[]}
    />
  );
  const doneOnly = () => (
    <View style={styles.done}>
      <Button
        size="md"
        label={loadCopy.close}
        onPress={onClose}
        testID="me-device-done"
      />
    </View>
  );

  // The link was followed, so the sheet says it is reading the app, or why it couldn't.
  if (!phone) {
    return (
      <View testID="me-device-sheet">
        <DialogHeader
          title={loadCopy.title}
          titleId={ME_DEVICE_TITLE_ID}
        />
        <View style={styles.content}>
          {loadFailure ? (
            <Alert
              tone="danger"
              role="alert"
              action={{
                label: loadCopy.tryAgain,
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
          ) : (
            <Text
              role="status"
              style={[text, { color: ui.color("muted") }]}
              testID="me-device-loading"
            >
              {loadCopy.loading}
            </Text>
          )}
        </View>
        {closeOnly()}
      </View>
    );
  }

  const person = phone.person;
  // Nothing to choose for another kind of app, or one revoked: Checkup has moved on, and the sheet says so.
  // Chosen here, or matched already (FamilyFi saw it, or the list reloaded after choosing) and in the child's group: say so.
  // One matched in another group is Checkup's other finding: nothing to choose here. One whose device
  // FamilyFi has since forgotten is chosen again.
  const matched = person
    ? ((phone.networkMac
        ? devices.find((device) => device.mac === phone.networkMac)
        : undefined) ??
      devices.find((device) => device.pairedApp?.id === pairedId))
    : undefined;
  const nothingToChoose =
    !person ||
    phone.clientType !== "me" ||
    Boolean(phone.revokedAt) ||
    (!linked && matched && matched.groupId !== person.id);
  if (nothingToChoose || !person) {
    return (
      <View testID="me-device-sheet">
        <DialogHeader
          title={loadCopy.title}
          titleId={ME_DEVICE_TITLE_ID}
        />
        <View style={styles.content}>
          <Text
            style={[text, { color: ui.color("ink-2") }]}
            testID="me-device-nothing"
          >
            {loadCopy.nothing}
          </Text>
        </View>
        {doneOnly()}
      </View>
    );
  }
  const copy = meChooseCopy(phone.displayName, person.name, words);

  const done = linked ?? (matched ? deviceName(matched, words) : null);
  if (done) {
    return (
      <View testID="me-device-sheet">
        <DialogHeader title={copy.title} titleId={ME_DEVICE_TITLE_ID} />
        <View style={styles.content}>
          <Alert tone="success" role="status" testID="me-device-linked">
            {copy.done(done)}
          </Alert>
        </View>
        {doneOnly()}
      </View>
    );
  }

  const choices = meDeviceChoices(devices, person.id, words);
  // Nothing is chosen until the parent taps a row: the first one may be off, or someone else's.
  const chosen = choices.find((device) => device.mac === picked);
  const value = chosen?.mac ?? "";
  // The chosen one stays listed whatever the search.
  const shown = choices.filter(
    (device) => device.mac === value || matchesDeviceSearch(device, query, undefined, words),
  );
  const nothingFound =
    query.trim() !== "" &&
    !choices.some(
      (device) => device.mac !== value && matchesDeviceSearch(device, query, undefined, words),
    );
  const sections = [
    {
      label: copy.inGroup,
      devices: shown.filter((device) => device.groupId === person.id),
      testID: "me-device-in-group",
    },
    {
      label: copy.noGroup,
      devices: shown.filter((device) => !device.groupId),
      testID: "me-device-no-group",
    },
  ].filter((section) => section.devices.length);

  async function save() {
    if (!chosen) return;
    setSaving(true);
    setFailure(null);
    const saved = await choosePairedAppDevice(mutate, pairedId, chosen.mac);
    if (saved === undefined) {
      setSaving(false);
      setFailure(getError?.() ?? { text: copy.failed });
      return;
    }
    // The device may have moved into the child's group, and Devices marks it; Checkup follows.
    await reload?.();
    void request("/api/v1/checkup/run", { method: "POST" }).catch(
      () => undefined,
    );
    setSaving(false);
    setLinked(deviceName(chosen, words));
  }

  return (
    <View testID="me-device-sheet">
      <DialogHeader
        title={copy.title}
        body={choices.length ? copy.body : undefined}
        titleId={ME_DEVICE_TITLE_ID}
      />
      <View style={styles.content}>
        {choices.length ? null : (
          <Text style={[text, { color: ui.color("ink-2") }]}>{copy.none}</Text>
        )}
        {choices.length > SEARCH_FROM ? (
          <ui.TextField
            label={devicesCopy(words).search}
            placeholder={devicesCopy(words).search}
            value={query}
            onChange={setQuery}
            search
            testID="me-device-search"
          />
        ) : null}
        {nothingFound ? (
          <Text style={[text, { color: ui.color("muted") }]}>
            {copy.noMatch}
          </Text>
        ) : null}
        {sections.length ? (
          <ScrollView
            style={{ maxHeight: listHeight }}
            contentContainerStyle={styles.sections}
            nestedScrollEnabled
            testID="me-device-list"
          >
            {sections.map((section) => (
              <View key={section.testID} style={styles.section}>
                <Text
                  aria-hidden
                  style={[text, styles.label, { color: ui.color("muted") }]}
                >
                  {section.label}
                </Text>
                <View
                  role="radiogroup"
                  aria-label={section.label}
                  style={[
                    styles.list,
                    {
                      backgroundColor: ui.color("field-soft"),
                      borderColor: ui.color("control-line"),
                    },
                  ]}
                  testID={section.testID}
                >
                  {section.devices.map((device, index) => {
                    const selected = device.mac === value;
                    const name = deviceName(device, words);
                    // Its address too, or its MAC without one: two devices can share a name and a state.
                    const state = `${presenceSummary(device, timezone, now, words)} · ${device.ip ?? device.mac}`;
                    return (
                      <Pressable
                        key={device.mac}
                        role="radio"
                        aria-checked={selected}
                        aria-label={`${name}, ${state}`}
                        aria-disabled={saving}
                        disabled={saving}
                        onPress={() => setPicked(device.mac)}
                        style={({ pressed }) => [
                          styles.row,
                          index > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: ui.color("hairline"),
                          },
                          selected && {
                            backgroundColor: ui.color("accent-wash"),
                          },
                          (pressed || saving) && { opacity: PRESS_OPACITY },
                        ]}
                        testID={`me-device-option-${device.mac}`}
                      >
                        <DeviceMark hostname={device.hostname} />
                        <View style={styles.rowText}>
                          <Text
                            style={[
                              text,
                              styles.name,
                              { color: ui.color("ink") },
                            ]}
                          >
                            {name}
                          </Text>
                          <Text style={[text, { color: ui.color("ink-2") }]}>
                            {state}
                          </Text>
                        </View>
                        {selected ? (
                          <ui.Icon
                            name="check"
                            size={20}
                            color={ui.color("accent")}
                          />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </ScrollView>
        ) : null}
        {choices.length ? (
          <Text style={[text, { color: ui.color("ink-2") }]}>
            {copy.notListed}
          </Text>
        ) : null}
        {failure ? (
          <Alert
            tone="danger"
            role="alert"
            action={
              failure.link
                ? { label: failure.link.label, href: failure.link.url }
                : undefined
            }
            testID="me-device-error"
          >
            {failure.text}
          </Alert>
        ) : null}
      </View>
      {choices.length ? (
        <DialogFooter
          onCancel={onClose}
          cancelDisabled={saving}
          cancelTestID="me-device-close"
          actions={[
            {
              label: saving
                ? copy.saving
                : copy.save(chosen?.groupId === person.id),
              onPress: () => void save(),
              busy: saving,
              disabled: disabled || saving || !chosen,
              testID: "me-device-save",
            },
          ]}
        />
      ) : (
        doneOnly()
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingHorizontal: 18, paddingVertical: 14 },
  sections: { gap: 12 },
  done: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 18,
  },
  section: { gap: 6 },
  label: { fontWeight: "600" },
  list: { borderWidth: 1.5, borderRadius: 7, overflow: "hidden" },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  rowText: { flex: 1, minWidth: 0 },
  name: { fontWeight: "500" },
});
