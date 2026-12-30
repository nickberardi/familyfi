"use client";

import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { isEnglish } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";
import { initials } from "@/lib/display";
import type { HouseholdStore } from "@/lib/household-store";
import { HOUSE_RADIUS_DEFAULT_METERS, REQUEST_FIGURES, asksCardCopy, houseAreaChanged, houseAreaCopy, houseWifiLine, routeLookupCopy, settingsCopy, askWaitChoices, houseRadiusChoices, housePlaceText, parseHousePlace, gatewayFacts, householdMemberNote, keyState, keyStatusLine, removeAdminConfirm, removeLoginConfirm, consoleTimezoneHint, requestFigure } from "@/lib/settings-copy";
import { alertsCardCopy } from "@/lib/alert-copy";
import { addFamilyMember, removeLogin, saveHouseArea, saveTimezone, setAdmin, setAlertsRelay, setAskWait, setFamilyRole, setRouteLookup } from "@/lib/settings-writes";
import type { HouseArea } from "@/lib/house-area";
import type { Account, GatewayHealth, Group, UnifiSettings } from "@/lib/types";

import { AddMemberField } from "./AddMemberField";
import { Alert } from "./Alert";
import { Button } from "./Button";
import { AdminControl } from "./AdminControl";
import { Disclosure } from "./Disclosure";
import { FormField } from "./FormField";
import { FamilyRolePicker } from "./FamilyRolePicker";
import { TimezoneField } from "./TimezoneField";
import { PRESS_OPACITY, tokenOf, useUI } from "./UIContext";
import { Unbroken } from "./Unbroken";
import { useLargeText } from "./use-large-text";

const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

type Mutate = HouseholdStore["mutate"];

function useText() {
  const ui = useUI();
  return (size: number, lineHeight: number, token: string) => ({ fontFamily: ui.font, fontSize: size, lineHeight, color: ui.color(token) });
}

function Card({ title, sub, children, testID }: { title: string; sub?: string; children: ReactNode; testID?: string }) {
  const ui = useUI();
  const text = useText();
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]} testID={testID}>
      <View style={[styles.cardHead, { borderBottomColor: ui.color("hairline-card") }]}>
        <Text style={[text(14, 20, "ink"), styles.bold]}>{title}</Text>
        {sub ? <Text style={text(14, 20, "ink-2")}>{sub}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function FilledButton({ label, onPress, disabled, testID }: { label: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const ui = useUI();
  const text = useText();
  return (
    <Pressable
      role="button"
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.filled, { backgroundColor: ui.color("accent") }, disabled && { opacity: 0.4 }, pressed && !disabled && { opacity: PRESS_OPACITY }]}
    >
      <Text style={[text(14, 20, "ink-on-fill"), styles.bold]}>{label}</Text>
    </Pressable>
  );
}

/**
 * The gateway's facts and the household's time zone. `children` follows them: the web's connection
 * editor, or a client's note that the connection is changed on the web.
 */
export function GatewayCard({
  unifi,
  timezone,
  consoleTimezone,
  mutate,
  disabled,
  children,
}: {
  unifi: UnifiSettings | null;
  timezone: string;
  /** The UniFi console's own time zone, where FamilyFi could read it: it fills the field in while it differs. */
  consoleTimezone?: string;
  mutate: Mutate;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const words = useWords();
  const COPY = settingsCopy(words);
  const ui = useUI();
  const text = useText();
  // The console's zone fills the field in while it differs from the saved one; nothing is saved until
  // the parent saves, as the house area works.
  const start = consoleTimezone ?? timezone;
  const key = `${timezone}|${start}`;
  const [draft, setDraft] = useState(start);
  const [shown, setShown] = useState(key);
  // A saved or reloaded zone replaces the draft, as the web's page adopts the household's.
  if (key !== shown) {
    setShown(key);
    setDraft(start);
  }
  const hint = consoleTimezoneHint(timezone, consoleTimezone, draft, words);
  return (
    <Card title={COPY.gateway} testID="settings-gateway">
      {gatewayFacts(unifi, words).map((fact, index) => (
        <View key={fact.k} style={[styles.fact, index > 0 && { borderTopWidth: 1, borderTopColor: ui.color("hairline") }]}>
          <Text style={[text(14, 20, "muted"), styles.factKey]}>{fact.k}</Text>
          <Text style={[text(14, 20, "ink"), styles.factValue, fact.mono && { fontFamily: MONO }]}>{fact.v}</Text>
        </View>
      ))}
      <View style={[styles.row, styles.timezone, { borderTopColor: ui.color("hairline") }]}>
        <View style={styles.timezoneField}>
          <TimezoneField value={draft} onChange={setDraft} disabled={disabled} />
        </View>
        <FilledButton label={COPY.saveTimezone} onPress={() => void saveTimezone(mutate, draft)} disabled={disabled} testID="settings-save-timezone" />
      </View>
      {hint ? (
        <Text style={[text(14, 20, "muted"), styles.timezoneHint]} aria-live="polite" testID="settings-timezone-console">
          {hint}
        </Text>
      ) : null}
      {children}
    </Card>
  );
}

/** The masked UniFi key, whether it works, and what FamilyFi can and cannot do with it. `children` is the web's key editor. */
export function KeyCard({
  unifi,
  issuer,
  stored,
  children,
}: {
  unifi: UnifiSettings | null;
  /** Who can replace the key, as this client says it. */
  issuer?: string;
  stored?: string;
  children?: ReactNode;
}) {
  const words = useWords();
  const COPY = settingsCopy(words);
  const ui = useUI();
  const text = useText();
  const state = keyState(unifi, words);
  const keyLine = keyStatusLine(unifi, words);
  return (
    <Card title={COPY.key} testID="settings-key">
      <View style={styles.keyBody}>
        <View style={styles.keyRow}>
          <Text style={[text(14, 20, "ink"), { fontFamily: MONO }]} testID="settings-key-masked">
            {unifi?.apiKeyMasked ?? COPY.noKey}
          </Text>
          <Text style={[text(14, 20, tokenOf(state.ink)), styles.bold, styles.chip, { backgroundColor: ui.color(tokenOf(state.bg)) }]}>{state.label}</Text>
        </View>
        {keyLine ? <Text style={[text(14, 20, "muted"), styles.keyLine]}>{keyLine}</Text> : null}
        <Text style={[text(14, 20, "muted"), styles.note, { backgroundColor: ui.color("note-fill") }]}>{issuer ?? COPY.keyIssuer}</Text>
        {children}
        <Text style={[text(14, 20, "muted"), styles.stored]}>{stored ?? COPY.keyStored}</Text>
      </View>
    </Card>
  );
}

/** How hard FamilyFi itself has been working the gateway lately, and its five busiest endpoints. */
export function GatewayRequestsCard({ requests }: { requests: GatewayHealth["requests"] }) {
  const words = useWords();
  const ui = useUI();
  const text = useText();
  const large = useLargeText();
  return (
    <Card title={words.t("settings.gatewayRequestsTitle")} sub={words.t("settings.gatewayRequestsWindow", { minutes: requests.windowSec / 60 })} testID="settings-gateway-requests">
      <View style={styles.counts}>
        {REQUEST_FIGURES.map((kind) => {
          const figure = requestFigure(kind, requests, words);
          return (
            <View key={kind}>
              <Text style={[text(24, 30, kind === "failed" && requests.errors > 0 ? "danger" : "ink"), styles.count]}>{figure.value}</Text>
              <Text style={text(14, 20, "muted")}>{figure.label}</Text>
            </View>
          );
        })}
      </View>
      {requests.endpoints.slice(0, 5).map((entry) => (
        <View key={entry.endpoint} style={[styles.endpoint, large && styles.endpointLarge, { borderTopColor: ui.color("hairline") }]}>
          <Text style={[text(14, 20, "muted"), large ? styles.endpointName : styles.grow, { fontFamily: MONO }]}>{entry.endpoint}</Text>
          <Text style={[text(14, 20, "ink"), !large && styles.endpointCount, { fontFamily: MONO }]}>×{entry.count}</Text>
          <Text style={[text(14, 20, "muted"), !large && styles.endpointMs, { fontFamily: MONO }]}>{words.t("settings.gatewayRequestsMilliseconds", { ms: Math.round(entry.averageMs) })}</Text>
        </View>
      ))}
    </Card>
  );
}

/**
 * Where this house is: a place and a size, which a family's devices use to tell which of its houses
 * they are at, and the Wi-Fi names FamilyFi read from UniFi, which they use when location can't say.
 * A server before API 2.2.0 leaves `area` out (`undefined`) and the card is not shown. Until an area
 * is saved, the place the UniFi console's map holds fills the fields in, for the parent to check and save.
 */
export function HouseAreaCard({
  area,
  wifiNames,
  consoleArea,
  consoleLink,
  mutate,
  disabled,
}: {
  area: HouseArea | null;
  wifiNames: string[];
  /** Where the console's map puts the house, where FamilyFi could read it. */
  consoleArea?: HouseArea;
  /**
   * How FamilyFi reaches the UniFi console, where the reader knows. A local key can't read the
   * console's map, so with one the card says a cloud key fills the area in, or to type it.
   */
  consoleLink?: "local" | "cloud";
  mutate: Mutate;
  disabled?: boolean;
}) {
  const words = useWords();
  const ui = useUI();
  const text = useText();
  const H = houseAreaCopy(words);
  // Cleared here: the field stays empty rather than refilling from the console at once.
  const [cleared, setCleared] = useState(false);
  // The saved area, else the console's offer: nothing is saved until the parent saves.
  const start = area ?? (cleared ? null : consoleArea) ?? null;
  const [place, setPlace] = useState(housePlaceText(start));
  const [radius, setRadius] = useState(start?.radiusMeters ?? HOUSE_RADIUS_DEFAULT_METERS);
  const key = start ? `${area ? "" : "console:"}${start.latitude},${start.longitude},${start.radiusMeters}` : "";
  const [shown, setShown] = useState(key);
  // A saved or reloaded area replaces the draft, as the time zone does; another setting saved does not.
  if (key !== shown) {
    setShown(key);
    setPlace(housePlaceText(start));
    setRadius(start?.radiusMeters ?? HOUSE_RADIUS_DEFAULT_METERS);
  }
  // Which write is running, so only Save says "Saving…" and both buttons lock meanwhile.
  const [writing, setWriting] = useState<"save" | "clear" | null>(null);
  const busy = writing !== null;
  const parsed = parseHousePlace(place, words);
  // Still the console's place, unsaved: the hint says where it came from.
  const offered = !area && consoleArea !== undefined && parsed !== null && !houseAreaChanged(consoleArea, place, consoleArea.radiusMeters, words);
  const typed = place.trim() !== "";
  const changed = houseAreaChanged(area, place, radius, words);
  const size = Platform.OS === "web" ? "md" : "lg";
  const write = async (next: HouseArea | null) => {
    setWriting(next ? "save" : "clear");
    try {
      await saveHouseArea(mutate, next);
    } finally {
      setWriting(null);
    }
  };
  const save = () => {
    if (!parsed || !changed || disabled || busy) return;
    // A size-only change keeps the saved place exactly, not as the field rounds it.
    const samePlace = area && !houseAreaChanged(area, place, area.radiusMeters, words);
    void write(samePlace ? { ...area, radiusMeters: radius } : { ...parsed, radiusMeters: radius });
  };
  // Clearing loses the saved place, so it asks first.
  const clear = async () => {
    if (disabled || busy || !(await ui.confirm({ ...H.clearConfirm, destructive: true }))) return;
    setCleared(true);
    void write(null);
  };
  return (
    <Card title={H.title} sub={H.sub} testID="settings-house-area">
      <View style={styles.areaBody}>
        {consoleLink === "local" && !offered ? (
          <View style={styles.areaNotice}>
            <Alert tone="info" title={H.cloudKeyTitle} role="status" testID="settings-house-cloud-key">
              {H.cloudKeyNote}
            </Alert>
          </View>
        ) : null}
        <FormField label={H.place}>
          <ui.TextField label={H.place} value={place} onChange={setPlace} placeholder={H.placePlaceholder} onSubmit={save} disabled={disabled} mono testID="settings-house-place" />
        </FormField>
        <Text style={[text(14, 20, typed && !parsed ? "danger" : "muted"), styles.areaHint]} aria-live="polite">
          {typed && !parsed ? H.invalid : offered ? H.fromConsole : H.placeHint}
        </Text>
        <View style={[styles.areaRow, styles.wrap]}>
          <View style={styles.timezoneField}>
            <FormField label={H.radius}>
              <ui.Select label={H.radius} value={String(radius)} options={houseRadiusChoices(radius, words).map((choice) => ({ value: String(choice.value), label: choice.label }))} onChange={(next) => setRadius(Number(next))} disabled={disabled} variant="field" testID="settings-house-radius" />
            </FormField>
          </View>
          <View style={styles.areaButtons}>
            {area ? <Button kind="quiet" size={size} label={H.clear} onPress={() => void clear()} disabled={disabled || busy} testID="settings-house-clear" /> : null}
            <Button kind="primary" size={size} label={writing === "save" ? H.saving : H.save} onPress={save} disabled={disabled || busy || !changed} busy={writing === "save"} testID="settings-house-save" />
          </View>
        </View>
      </View>
      {area ? null : (
        <View style={[styles.fact, { borderTopWidth: 1, borderTopColor: ui.color("hairline") }]}>
          <Text style={text(14, 20, "muted")}>{H.notSet}</Text>
        </View>
      )}
      <View style={[styles.fact, { borderTopWidth: 1, borderTopColor: ui.color("hairline") }]} testID="settings-house-wifi">
        <Text style={[text(14, 20, "muted"), styles.factKey]}>{H.wifi}</Text>
        <Text style={[text(14, 20, wifiNames.length ? "ink" : "muted"), styles.grow, wifiNames.length ? styles.wifiNames : null]}>{houseWifiLine(wifiNames, words)}</Text>
      </View>
    </Card>
  );
}

/**
 * Alerts: the household's switch for sending them through the push relay, and what the relay sees.
 * Each device turns its own alerts on in the app; Pair Device says which have.
 */
export function AlertsCard({
  enabled,
  mutate,
  disabled,
}: {
  enabled: boolean;
  mutate: Mutate;
  disabled?: boolean;
}) {
  const ui = useUI();
  const text = useText();
  const COPY = alertsCardCopy(useWords());
  return (
    <Card title={COPY.title} testID="settings-alerts">
      <View style={styles.alertsBody}>
        <View style={styles.alertsRow}>
          <View style={styles.grow}>
            <Text style={[text(14, 20, "ink"), styles.bold]}>{COPY.switchLabel}</Text>
            <Text style={text(14, 20, "muted")}>{COPY.description}</Text>
          </View>
          <ui.Toggle label={COPY.switchLabel} on={enabled} disabled={disabled} onToggle={() => void setAlertsRelay(mutate, !enabled)} testID="settings-alerts-toggle" />
        </View>
        <Disclosure title={COPY.disclosureTitle} testID="settings-alerts-disclosure">
          {COPY.disclosure.map((line) => (
            // One paragraph each: on the web a bare Text is inline and runs into the next.
            <View key={line} style={styles.alertsLine}>
              <Text style={text(14, 20, "ink-2")}>{line}</Text>
            </View>
          ))}
        </Disclosure>
      </View>
    </Card>
  );
}

/**
 * Finding home: the household's switch for publishing its signed routes to FamilyFi's lookup service,
 * where devices find a new address without pairing again, and what that service sees.
 */
export function RouteLookupCard({ enabled, mutate, disabled }: { enabled: boolean; mutate: Mutate; disabled?: boolean }) {
  const ui = useUI();
  const text = useText();
  const COPY = routeLookupCopy(useWords());
  return (
    <Card title={COPY.title} testID="settings-route-lookup">
      <View style={styles.alertsBody}>
        <View style={styles.alertsRow}>
          <View style={styles.grow}>
            <Text style={[text(14, 20, "ink"), styles.bold]}>{COPY.switchLabel}</Text>
            <Text style={text(14, 20, "muted")}>{COPY.description}</Text>
          </View>
          <ui.Toggle label={COPY.switchLabel} on={enabled} disabled={disabled} onToggle={() => void setRouteLookup(mutate, !enabled)} testID="settings-route-lookup-toggle" />
        </View>
        <Disclosure title={COPY.disclosureTitle} testID="settings-route-lookup-disclosure">
          {COPY.disclosure.map((line) => (
            <View key={line} style={styles.alertsLine}>
              <Text style={text(14, 20, "ink-2")}>{line}</Text>
            </View>
          ))}
        </Disclosure>
      </View>
    </Card>
  );
}

/**
 * How long a person's ask waits for an answer before it closes, how long after Not now before
 * they can ask again, and the heads-up before a block (`ahead`). Each saves when it is chosen. A server
 * before asks leaves the two waits out (`undefined`) and the card is not shown; one before the heads-up
 * setting leaves `ahead` out and the card shows the waits alone.
 */
export function AsksCard({
  timeout,
  wait,
  ahead,
  mutate,
  disabled,
}: {
  timeout: number;
  wait: number;
  /** The heads-up's lead; servers before API 2.1.0 leave it out, and the field is not shown. */
  ahead?: number;
  mutate: Mutate;
  disabled?: boolean;
}) {
  const ui = useUI();
  const text = useText();
  const words = useWords();
  const COPY = asksCardCopy(words);
  return (
    <Card title={COPY.title} sub={COPY.sub} testID="settings-asks">
      <View style={styles.asksBody}>
        <FormField label={COPY.timeout}>
          <ui.Select
            label={COPY.timeout}
            value={String(timeout)}
            options={askWaitChoices("timeout", timeout, words).map((choice) => ({ value: String(choice.value), label: choice.label }))}
            onChange={(next) => void setAskWait(mutate, { askTimeoutMinutes: Number(next) })}
            disabled={disabled}
            variant="field"
            testID="settings-ask-timeout"
          />
        </FormField>
        <Text style={[text(14, 20, "muted"), styles.asksNote]}>{COPY.timeoutNote}</Text>
        <FormField label={COPY.wait}>
          <ui.Select
            label={COPY.wait}
            value={String(wait)}
            options={askWaitChoices("wait", wait, words).map((choice) => ({ value: String(choice.value), label: choice.label }))}
            onChange={(next) => void setAskWait(mutate, { askWaitMinutes: Number(next) })}
            disabled={disabled}
            variant="field"
            testID="settings-ask-wait"
          />
        </FormField>
        {ahead !== undefined ? (
          <>
            <FormField label={COPY.ahead}>
              <ui.Select
                label={COPY.ahead}
                value={String(ahead)}
                options={askWaitChoices("ahead", ahead, words).map((choice) => ({ value: String(choice.value), label: choice.label }))}
                onChange={(next) => void setAskWait(mutate, { askAheadMinutes: Number(next) })}
                disabled={disabled}
                variant="field"
                testID="settings-ask-ahead"
              />
            </FormField>
            <Text style={[text(14, 20, "muted"), styles.asksNote]}>{COPY.aheadNote}</Text>
          </>
        ) : null}
      </View>
    </Card>
  );
}

/**
 * Who is in the household: the recovery admin, each family member with their role, admin and login,
 * and a row to add one. `onCreateLogin` opens the platform's new-login form for an adult without one.
 */
export function HouseholdCard({
  groups,
  accounts,
  mutate,
  disabled,
  onCreateLogin,
}: {
  groups: Group[];
  accounts: Account[];
  mutate: Mutate;
  disabled?: boolean;
  onCreateLogin: (group: Group) => void;
}) {
  const words = useWords();
  const COPY = settingsCopy(words);
  const ui = useUI();
  const text = useText();
  const [name, setName] = useState("");
  const family = groups.filter((group) => group.kind === "family");
  const personal = accounts.filter((account) => !account.recovery);
  const recovery = accounts.find((account) => account.recovery);
  const add = () => {
    const trimmed = name.trim();
    if (!trimmed || disabled) return;
    void addFamilyMember(mutate, trimmed).then((result) => result && setName(""));
  };

  const avatar = (letters: string) => (
    <View style={[styles.avatar, { backgroundColor: ui.color("mark") }]}>
      <Text maxFontSizeMultiplier={1.2} style={[text(14, 20, "ink-on-fill"), styles.bold]}>
        {letters}
      </Text>
    </View>
  );

  return (
    <Card title={COPY.household} sub={COPY.householdSub} testID="settings-household">
      {recovery ? (
        <View style={[styles.row, styles.member]}>
          {avatar(initials(recovery.displayName))}
          <View style={styles.grow}>
            <Text style={[text(14, 20, "ink"), styles.bold]}>{recovery.displayName}</Text>
            <Text style={[text(14, 20, "muted"), styles.memberNote]}>{words.t("settings.recovery", { username: recovery.username, setting: "FAMILYFI_DEFAULT_PASSWORD" })}</Text>
          </View>
        </View>
      ) : null}
      {family.map((group) => {
        const account = personal.find((item) => item.groupId === group.id);
        const controls = (
          <>
            <FamilyRolePicker group={group} locked={Boolean(account)} onChange={(role) => void setFamilyRole(mutate, group, role)} disabled={disabled} />
            {group.familyRole === "adult" ? (
              <AdminControl
                name={group.name}
                on={Boolean(account?.isAdmin)}
                disabled={disabled}
                testID={`settings-admin-${group.id}`}
                onPress={async () => {
                  if (!account) return onCreateLogin(group);
                  // Turning it off signs them out and removes their paired devices, so it asks first.
                  if (account.isAdmin && !(await ui.confirm({ ...removeAdminConfirm(account, group, words), destructive: true }))) return;
                  void setAdmin(mutate, account, !account.isAdmin);
                }}
              />
            ) : null}
            {account ? (
              <Pressable
                role="button"
                disabled={disabled}
                onPress={async () => {
                  const go = await ui.confirm({ ...removeLoginConfirm(account, group, words), destructive: true });
                  if (go) void removeLogin(mutate, account);
                }}
                testID={`settings-remove-login-${group.id}`}
                style={({ pressed }) => [disabled && { opacity: 0.4 }, pressed && { opacity: PRESS_OPACITY }]}
              >
                <Text style={[text(14, 20, "danger"), styles.bold]}>{COPY.removeLogin}</Text>
              </Pressable>
            ) : null}
          </>
        );
        return (
          <View key={group.id} style={[styles.row, styles.member, styles.wrap, { borderTopWidth: 1, borderTopColor: ui.color("hairline") }]} testID={`settings-member-${group.id}`}>
            <View style={[styles.memberWho, !isEnglish(words) && styles.memberWhole]}>
              {avatar(group.monogram || initials(group.name))}
              <View style={styles.memberWords}>
                <Text style={[text(14, 20, "ink"), styles.bold]}>{group.name}</Text>
                <Text style={[text(14, 20, "muted"), styles.memberNote]}>
                  <Unbroken>{householdMemberNote(group, account, words)}</Unbroken>
                </Text>
              </View>
            </View>
            {isEnglish(words) ? controls : <View style={styles.memberControls}>{controls}</View>}
          </View>
        );
      })}
      <View style={[styles.row, styles.addRow, { borderTopColor: ui.color("hairline") }]}>
        <View style={styles.grow}>
          <AddMemberField value={name} onChange={setName} onSubmit={add} disabled={disabled} />
        </View>
        <FilledButton label={COPY.add} onPress={add} disabled={disabled || !name.trim()} testID="settings-add-member-button" />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  counts: { flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 8, paddingHorizontal: 18, paddingVertical: 14 },
  count: { fontWeight: "700", letterSpacing: -0.5 },
  endpoint: { flexDirection: "row", alignItems: "baseline", gap: 12, paddingHorizontal: 18, paddingVertical: 8, borderTopWidth: 1 },
  // At large text the endpoint takes its own line, over its count and time.
  endpointLarge: { flexWrap: "wrap" },
  endpointName: { width: "100%" },
  endpointCount: { minWidth: 44, textAlign: "right" },
  endpointMs: { minWidth: 64, textAlign: "right" },
  alertsBody: { paddingHorizontal: 18, paddingVertical: 14 },
  asksBody: { gap: 4, paddingHorizontal: 18, paddingVertical: 14 },
  asksNote: { marginBottom: 10 },
  alertsLine: { marginTop: 4 },
  alertsRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  cardHead: { gap: 2, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: 1 },
  bold: { fontWeight: "600" },
  grow: { flex: 1, minWidth: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18 },
  wrap: { flexWrap: "wrap" },
  fact: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 10 },
  factKey: { width: 130, flexShrink: 0 },
  factValue: { flex: 1, minWidth: 0, textAlign: "right", fontFamily: MONO },
  timezone: { flexWrap: "wrap", alignItems: "flex-end", paddingVertical: 12, borderTopWidth: 1 },
  timezoneField: { flexGrow: 1, flexBasis: 220, minWidth: 0 },
  timezoneHint: { paddingHorizontal: 18, paddingBottom: 12, marginTop: -4 },
  filled: { flexShrink: 0, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  keyBody: { paddingHorizontal: 18, paddingVertical: 16 },
  keyRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 10 },
  chip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  keyLine: { marginTop: 6 },
  note: { marginTop: 12, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, overflow: "hidden" },
  stored: { marginTop: 10 },
  member: { paddingVertical: 12 },
  memberWho: { flexDirection: "row", alignItems: "center", gap: 12, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 194 },
  // Longer languages: as wide as its words, so the controls go under them when both don't fit on one line.
  memberWhole: { flexBasis: "auto", maxWidth: "100%" },
  memberWords: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", minWidth: 0 },
  // They move as one, under the name (past the avatar and its gap).
  memberControls: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, flexShrink: 1, paddingLeft: 44 },
  memberNote: { marginTop: 2 },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  addRow: { gap: 10, paddingVertical: 12, borderTopWidth: 1 },
  areaBody: { paddingHorizontal: 18, paddingVertical: 14 },
  areaNotice: { marginBottom: 14 },
  areaHint: { marginTop: 6 },
  areaRow: { flexDirection: "row", alignItems: "flex-end", gap: 12, marginTop: 12 },
  areaButtons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 12, flexShrink: 1, marginLeft: "auto" },
  wifiNames: { textAlign: "right" },
});
