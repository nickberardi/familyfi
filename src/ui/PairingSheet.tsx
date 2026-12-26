"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { countdown, transportLabel } from "@/lib/connection-routes";
import { isPrivateMac, privateAddressCopy } from "@/lib/checkup";
import { deviceName } from "@/lib/device-assign";
import { meNetworkCopy } from "@/lib/paired-app";
import { expiresLine } from "@/lib/pair-device";
import { PAIRING_LINK_LABEL, PAIRING_LINK_NOTE, pairingLink, pairingLinkAllowed, runsFamilyFiApp } from "@/lib/pairing-link";

import { Alert } from "./Alert";
import { FormField } from "./FormField";
import { PairingAccountField } from "./PairingAccountField";
import { PairingNameField } from "./PairingNameField";
import { QrCode } from "./QrCode";
import { PRESS_OPACITY, useUI } from "./UIContext";
import type { Pairing } from "./use-pairing";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

function useText() {
  const ui = useUI();
  return (size: number, lineHeight: number, token: string) => ({ fontFamily: ui.font, fontSize: size, lineHeight, color: ui.color(token) });
}

/** The pairing code as text, with Copy beside it. */
function CopyRow({ label, name, value, copyLabel, copiedLabel }: { label: string; /** The button's spoken name, "Copy pairing code". */ name: string; value: string; copyLabel: string; copiedLabel: string }) {
  const ui = useUI();
  const text = useText();
  const [copied, setCopied] = useState(false);
  return (
    <View>
      <Text style={[text(14, 20, "muted"), styles.bold]}>{label}</Text>
      <View style={styles.copyRow}>
        <Text selectable style={[text(14, 20, "ink"), styles.code, { backgroundColor: ui.color("field"), fontFamily: MONO }]} testID="pairing-code">
          {value}
        </Text>
        <Pressable
          role="button"
          aria-label={name}
          onPress={() =>
            void ui.copyText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
          testID="pairing-copy"
          style={({ pressed }) => [styles.copy, { borderColor: ui.color("line") }, pressed && { opacity: PRESS_OPACITY }]}
        >
          <ui.Icon name="copy" size={16} color={ui.color("accent")} />
          <Text style={[text(14, 20, "accent"), styles.bold]}>{copied ? copiedLabel : copyLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The pairing code as a link the app opens, in a browser on a device the app runs on: a Mac has no
 * camera to scan with, and a phone cannot scan its own screen. The app's own sheet never shows it.
 */
/** react-native-web's `href`, which React Native's own types do not know. */
const WEB_LINK = (href: string): object => ({ href });

function AppLink({ code }: { code: string }) {
  const { t } = useWords();
  const text = useText();
  // The server's render knows no browser, so it draws none; the browser adds it.
  const shown = useSyncExternalStore(
    () => () => undefined,
    () => Platform.OS === "web" && runsFamilyFiApp(navigator.userAgent),
    () => false,
  );
  if (!shown) return null;
  return (
    <View style={styles.appLink}>
      {/* In this tab: the system hands the link to the app, and a new tab would stay behind, empty. */}
      {/* A real anchor on the web (react-native-web draws one for `href`), so the keyboard opens it too. */}
      <Pressable role="link" {...WEB_LINK(pairingLink(code))} testID="pairing-link" style={({ pressed }) => pressed && { opacity: PRESS_OPACITY }}>
        <Text style={[text(14, 20, "accent"), styles.bold]}>{t(PAIRING_LINK_LABEL)}</Text>
      </Pressable>
      <Text style={text(14, 20, "muted")}>{t(PAIRING_LINK_NOTE)}</Text>
    </View>
  );
}

/**
 * After FamilyFi Me is paired: the phone FamilyFi saw on home Wi-Fi and the group it is in, with the
 * steps to turn off a private Wi-Fi address; or, when FamilyFi didn't see it, the devices on now in
 * no group to choose it from.
 */
function MeNetworkStep({ pairing }: { pairing: Pairing }) {
  const words = useWords();
  const ui = useUI();
  const text = useText();
  const network = pairing.network;
  if (!network) return null;
  const privateAddress = privateAddressCopy(words);
  const copy = meNetworkCopy(pairing.personName || words.t("connect.meNetworkPerson"), words);
  if (network.status === "looking") {
    return (
      <Text role="status" style={text(14, 20, "muted")} testID="pairing-network-looking">
        {copy.looking}
      </Text>
    );
  }
  if (network.status === "found") {
    const device = network.device;
    const inOwnGroup = Boolean(pairing.child && device.groupId === pairing.child.groupId);
    const elsewhere = !inOwnGroup && device.groupId;
    const isPrivate = isPrivateMac(device.mac) && device.connectionType !== "wired";
    return (
      <View style={styles.stack} testID="pairing-network-found">
        <Text style={text(14, 20, "ink")}>
          <Text style={styles.bold}>{copy.found(deviceName(device, words))}</Text>
          {inOwnGroup ? ` ${copy.inGroup}` : ""}
        </Text>
        {elsewhere ? (
          <Alert tone="warning" testID="pairing-network-elsewhere">
            {copy.otherGroup(pairing.child?.groups.find((group) => group.id === device.groupId)?.name ?? null)}
          </Alert>
        ) : null}
        {elsewhere ? (
          <ui.Link href="/devices?filter=all">
            {/* Tall enough to touch in the app. */}
            <View style={Platform.OS === "web" ? undefined : styles.touch}>
              <Text style={[text(14, 20, "accent"), styles.bold]}>{copy.openDevices}</Text>
            </View>
          </ui.Link>
        ) : null}
        {isPrivate ? (
          <Alert tone="warning" title={copy.privateTitle} testID="pairing-network-private">
            {`${copy.privateBody}\n${privateAddress.iphone.label} ${privateAddress.iphone.steps}\n${privateAddress.android.label} ${privateAddress.android.steps}`}
          </Alert>
        ) : null}
      </View>
    );
  }
  if (network.candidates.length === 0) {
    return (
      <Alert tone="warning" testID="pairing-network-not-seen">
        {copy.notSeen}
      </Alert>
    );
  }
  return (
    <View style={styles.stack} testID="pairing-network-choose">
      <Text style={text(14, 20, "ink")}>{copy.choose}</Text>
      <FormField label={copy.chooseLabel}>
        <ui.Select
          label={copy.chooseLabel}
          value={pairing.picked}
          options={[
            ...network.candidates.map((device) => ({ value: device.mac, label: `${deviceName(device, words)}${device.ip ? ` · ${device.ip}` : ""}` })),
            { value: "", label: copy.notListed },
          ]}
          onChange={pairing.setPicked}
          variant="field"
          testID="pairing-network-select"
        />
      </FormField>
      {pairing.picked ? null : (
        <Alert tone="warning" testID="pairing-network-not-seen">
          {copy.notSeen}
        </Alert>
      )}
    </View>
  );
}

/**
 * What the pairing sheet shows: the route, the phone's name and the administrator it signs in as (or,
 * for FamilyFi Me on a child's phone, the family member it is for), then the code as a QR and text,
 * then the phone that used it.
 */
export function PairingBody({ pairing }: { pairing: Pairing }) {
  const words = useWords();
  const ui = useUI();
  const text = useText();
  const { copy, issued } = pairing;
  const error = pairing.error ? (
    <Text role="alert" style={[text(14, 20, "danger"), styles.bold]}>
      {pairing.error}
    </Text>
  ) : null;

  if (!issued) {
    return (
      <View style={styles.stack}>
        <View>
          <Text style={[text(14, 20, "muted"), styles.bold]}>{copy.route}</Text>
          <Text style={[text(14, 20, "ink"), styles.routeLine]} testID="pairing-route">
            <Text style={{ fontFamily: MONO }}>{pairing.route.url}</Text> · {transportLabel(pairing.route.transport, words)}
          </Text>
          <Text style={[text(14, 20, "muted"), styles.routeLine]}>{copy.routeNote}</Text>
        </View>
        <PairingNameField label={copy.phone} value={pairing.name} onChange={pairing.setName} />
        {pairing.child ? (
          pairing.child.groups.length ? (
            <FormField label={copy.forGroup}>
              <ui.Select
                label={copy.forGroup}
                value={pairing.child.groupId}
                options={pairing.child.groups.map((group) => ({ value: group.id, label: group.name }))}
                onChange={pairing.child.setGroupId}
                variant="field"
                testID="pairing-group"
              />
            </FormField>
          ) : (
            <View role="status" style={[styles.note, { backgroundColor: ui.color("note-fill") }]} testID="pairing-no-groups">
              <Text style={text(14, 20, "ink")}>{copy.noGroups}</Text>
            </View>
          )
        ) : pairing.noAccounts ? (
          // The link sits on its own line: a link inside running text does not lay out on every platform.
          <View role="status" style={[styles.note, { backgroundColor: ui.color("note-fill") }]} testID="pairing-no-accounts">
            <Text style={text(14, 20, "ink")}>{copy.noAccounts}</Text>
            <ui.Link href="/settings">
              <Text style={[text(14, 20, "accent"), styles.bold]}>{copy.noAccountsLink}</Text>
            </ui.Link>
          </View>
        ) : (
          <PairingAccountField label={copy.signsInAs} accounts={pairing.accounts} value={pairing.accountId} onChange={pairing.setAccountId} />
        )}
        {error}
      </View>
    );
  }

  return (
    <View style={styles.stack}>
      {pairing.claimed ? (
        <Text style={[text(14, 20, "on-ink"), styles.bold, styles.claimed, { backgroundColor: ui.color("on-tint") }]} testID="pairing-claimed">
          {copy.claimedLine}
        </Text>
      ) : null}
      {pairing.claimed ? <MeNetworkStep pairing={pairing} /> : null}
      {pairing.claimed ? null : (
        <>
          <View style={styles.qr}>
            <QrCode value={issued.code} label={copy.qrLabel} />
            {pairing.expired ? (
              <View style={[styles.veil, { backgroundColor: ui.color("card-veil") }]}>
                <Text style={[text(17, 25.5, "ink"), styles.heavy]}>{copy.expired}</Text>
              </View>
            ) : null}
          </View>
          <Text style={[text(14, 20, "muted"), styles.center]} testID="pairing-countdown">
            {pairing.expired ? copy.expiredLine : expiresLine(countdown(new Date(issued.expiresAt).getTime() - pairing.now), words)}
          </Text>
          <CopyRow label={copy.codeLabel} name={copy.copyCodeLabel} value={issued.code} copyLabel={copy.copy} copiedLabel={copy.copied} />
          {/* The link opens the parent's FamilyFi app, never FamilyFi Me. */}
          {pairing.expired || pairing.child || !pairingLinkAllowed(issued.code) ? null : <AppLink code={issued.code} />}
        </>
      )}
      {error}
    </View>
  );
}

function SheetButton({ label, primary, onPress, disabled, testID }: { label: string; primary?: boolean; onPress: () => void; disabled?: boolean; testID?: string }) {
  const ui = useUI();
  const text = useText();
  return (
    <Pressable
      role="button"
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        primary ? { backgroundColor: ui.color("accent") } : { borderWidth: 1, borderColor: ui.color("line") },
        disabled && { opacity: 0.4 },
        pressed && !disabled && { opacity: PRESS_OPACITY },
      ]}
    >
      <Text style={[text(14, 20, primary ? "ink-on-fill" : "accent"), styles.bold]}>{label}</Text>
    </Pressable>
  );
}

/** The pairing sheet's buttons for the step it is on. */
export function PairingActions({ pairing, onClose, disabled }: { pairing: Pairing; onClose: () => void; /** No new code while the view is stale. */ disabled?: boolean }) {
  const words = useWords();
  const { copy } = pairing;
  if (!pairing.issued) {
    return (
      <>
        <SheetButton label={copy.cancel} onPress={onClose} testID="pairing-cancel" />
        <SheetButton label={copy.show} primary disabled={disabled || pairing.busy || !pairing.ready} onPress={() => void pairing.generate()} testID="pairing-show" />
      </>
    );
  }
  if (pairing.claimed) {
    const network = pairing.network;
    if (network?.status === "notFound" && pairing.picked) {
      const meCopy = meNetworkCopy(pairing.personName || words.t("connect.meNetworkPerson"), words);
      return (
        <>
          <SheetButton label={meCopy.later} disabled={pairing.busy} onPress={onClose} testID="pairing-network-later" />
          <SheetButton label={pairing.busy ? meCopy.saving : meCopy.putIn} primary disabled={disabled || pairing.busy} onPress={() => void pairing.chooseNetworkDevice(pairing.picked)} testID="pairing-network-put" />
        </>
      );
    }
    return <SheetButton label={copy.done} primary onPress={onClose} testID="pairing-done" />;
  }
  return (
    <>
      <SheetButton label={copy.cancel} onPress={onClose} testID="pairing-cancel" />
      <SheetButton label={copy.newCode} primary disabled={disabled || pairing.busy} onPress={() => void pairing.generate()} testID="pairing-new-code" />
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  bold: { fontWeight: "600" },
  heavy: { fontWeight: "700" },
  routeLine: { marginTop: 4 },
  copyRow: { marginTop: 4, flexDirection: "row", alignItems: "center", gap: 8 },
  code: { flex: 1, minWidth: 0, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: "hidden" },
  copy: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  appLink: { gap: 2, alignItems: "flex-start" },
  qr: { alignSelf: "center" },
  veil: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  center: { textAlign: "center" },
  note: { gap: 6, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10 },
  touch: { minHeight: 44, justifyContent: "center" },
  claimed: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, overflow: "hidden" },
  button: { borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
});
