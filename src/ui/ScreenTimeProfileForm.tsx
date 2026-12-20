"use client";

import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { ruleWhenLines } from "@/lib/rule-list";
import type { Rule } from "@/lib/rules";
import {
  MAX_PROFILE_NAME,
  PROFILE_SETTINGS,
  SCREEN_TIME_COPY,
  addProfileWebsite,
  countsText,
  draftCounts,
  picked,
  profileWebsites,
  removeProfileWebsite,
  setProfileWebFilter,
  settingsDevice,
  toggleProfileRule,
  toggleProfileSetting,
  webFilterChoice,
  type PickApps,
  type ProfileDraft,
  type WebFilterChoice,
  type ScreenTimeCounts,
  type ScreenTimeProfile,
} from "@/lib/screen-time-profiles";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { EditorSection } from "./EditorSection";
import { RuleNameField } from "./RuleNameField";
import { Tick } from "./Tick";
import { PRESS_OPACITY, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";

const COPY = SCREEN_TIME_COPY.profile;
const MONO = Platform.select({ web: "var(--font-mono)", ios: "Menlo", default: "monospace" });

/**
 * A Screen Time profile's page, shared by every client: its name, what it does, its apps, the
 * rules that turn it on, and the settings and websites that change with it (unless `withSettings` is false). Only an iPhone or iPad can open Apple's app picker (`pickApps`); the web
 * and Android show how much is picked and where to change it. Save belongs to the page around it.
 */
export function ScreenTimeProfileForm({
  draft,
  saved,
  childName,
  phones = [],
  rules,
  others,
  error,
  edit,
  pickApps,
  onDelete,
  disabled = false,
  withSettings = true,
}: {
  draft: ProfileDraft;
  /** The saved profile, with its pick when the page can open Apple's picker; null for a new one. */
  saved: ScreenTimeProfile | null;
  childName: string;
  /** The names of the child's FamilyFi Me iPhones and iPads (`childPhonesOf`, with a Screen Time permission told), so the settings' note names the one. */
  phones?: readonly string[];
  /**
   * False hides the settings and websites, for a server too old to take them (the FamilyFi app gates on its API version); nothing is sent for them then.
   * @removeIn 2.7.0 Remove `withSettings` and always show both cards (Nick, 2026-12-20). The apps drop their API 2.5.0 gate with it, and raise `x-min-server` to 2.5.0 in the same change.
   */
  withSettings?: boolean;
  /** The rules that cover the child (`profileRules`). */
  rules: Pick<Rule, "id" | "name" | "mode" | "windows">[];
  /** The child's other profiles, to say where a rule is now. */
  others: Pick<ScreenTimeProfile, "name" | "ruleIds">[];
  error: string;
  edit: (next: (draft: ProfileDraft) => ProfileDraft) => void;
  pickApps?: PickApps;
  onDelete?: () => void;
  disabled?: boolean;
}) {
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const counts = draftCounts(draft, saved);
  return (
    <View style={styles.form}>
      {error ? (
        <Alert tone="danger" role="alert" testID="profile-error">
          {error}
        </Alert>
      ) : null}

      <EditorSection title={COPY.name.title} note={COPY.name.note(childName)}>
        <RuleNameField label={COPY.name.label}>
          <ui.TextField
            label={COPY.name.label}
            value={draft.name}
            onChange={(name) => edit((current) => ({ ...current, name }))}
            placeholder={COPY.name.placeholder}
            maxLength={MAX_PROFILE_NAME}
            disabled={disabled}
            testID="profile-name"
          />
        </RuleNameField>
      </EditorSection>

      <EditorSection title={COPY.mode.title} note={draft.mode === "block" ? COPY.mode.blockNote : COPY.mode.allowOnlyNote}>
        <ui.Segmented
          name={COPY.mode.title}
          value={draft.mode}
          segments={[
            { value: "block", label: COPY.mode.block },
            { value: "allowOnly", label: COPY.mode.allowOnly },
          ]}
          onChange={(mode) => edit((current) => ({ ...current, mode: mode as ProfileDraft["mode"] }))}
          disabled={disabled}
          testID="profile-mode"
        />
      </EditorSection>

      <EditorSection title={COPY.apps.title} note={pickApps ? COPY.apps.noteApple(childName) : COPY.apps.noteElsewhere(childName)}>
        <PickedApps
          counts={counts}
          none={pickApps ? COPY.apps.noneApple : saved ? COPY.apps.noneElsewhere : COPY.apps.noneNew}
          elsewhere={pickApps ? undefined : COPY.apps.elsewhere}
        />
        {pickApps ? (
          <Button
            label={picked(counts) ? COPY.apps.change : COPY.apps.choose}
            kind={picked(counts) ? "secondary" : "primary"}
            disabled={disabled}
            onPress={() => {
              void pickApps(COPY.apps.pickerTitle(draft.name.trim()), draft.pick?.selection ?? saved?.selection ?? null).then((pick) => {
                if (pick) edit((current) => ({ ...current, pick }));
              });
            }}
            testID="profile-choose-apps"
          />
        ) : null}
      </EditorSection>

      <EditorSection title={COPY.when.title} note={COPY.when.note(childName)}>
        {rules.length === 0 ? <Text style={[text, { color: ui.color("ink-2") }]}>{COPY.when.none(childName)}</Text> : null}
        <View>
          {rules.map((rule, index) => {
            const on = draft.ruleIds.includes(rule.id);
            const other = on ? undefined : others.find((profile) => profile.ruleIds.includes(rule.id));
            const when = ruleWhenLines(rule)
              .map((line) => (line.days ? `${line.days}, ${line.times}` : line.times))
              .join(" · ");
            return (
              <Pressable
                key={rule.id}
                role="checkbox"
                aria-checked={on}
                aria-disabled={disabled}
                disabled={disabled}
                onPress={() => edit((current) => toggleProfileRule(current, rule.id))}
                testID={`profile-rule-${rule.id}`}
                style={({ pressed }) => [styles.rule, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.color("hairline") }, pressed && { opacity: PRESS_OPACITY }]}
              >
                <Tick on={on} />
                <View style={styles.words}>
                  <Text style={[text, styles.strong, { color: ui.color("ink") }]}>{rule.name}</Text>
                  <Text style={[text, { color: ui.color("ink-2") }]}>{when}</Text>
                  {other ? <Text style={[text, { color: ui.color("ink-3") }]}>{COPY.when.onOther(other.name)}</Text> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </EditorSection>

      {withSettings ? (
        <>
          <EditorSection title={COPY.settings.title} note={COPY.settings.note(settingsDevice(childName, phones), draft.name.trim())}>
            <View>
              {PROFILE_SETTINGS.map((setting, index) => (
                <View key={setting} style={[styles.setting, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.color("hairline") }]}>
                  <View style={styles.words}>
                    <Text style={[text, styles.strong, { color: ui.color("ink") }]}>{COPY.settings[setting].label}</Text>
                    <Text style={[text, { color: ui.color("ink-2") }]}>{COPY.settings[setting].note}</Text>
                  </View>
                  <ui.Toggle
                    label={COPY.settings[setting].label}
                    on={draft.settings[setting] === true}
                    onToggle={() => edit((current) => toggleProfileSetting(current, setting))}
                    onLabel={COPY.settings.blocked}
                    offLabel={COPY.settings.allowed}
                    showState
                    disabled={disabled}
                    testID={`profile-setting-${setting}`}
                  />
                </View>
              ))}
            </View>
          </EditorSection>

          <EditorSection title={COPY.websites.title} note={COPY.websites.note(draft.name.trim())}>
            <ui.Segmented
              name={COPY.websites.title}
              value={webFilterChoice(draft.settings)}
              segments={[
                { value: "off", label: COPY.websites.off },
                { value: "adult", label: COPY.websites.adult },
                { value: "only", label: COPY.websites.only },
              ]}
              onChange={(choice) => edit((current) => setProfileWebFilter(current, choice as WebFilterChoice))}
              disabled={disabled}
              testID="profile-web-filter"
            />
            {webFilterChoice(draft.settings) === "only" ? <ProfileWebsites draft={draft} edit={edit} disabled={disabled} /> : null}
          </EditorSection>
        </>
      ) : null}

      <Text style={[text, { color: ui.color("ink-3") }]}>{COPY.quiet(childName)}</Text>
      {onDelete ? (
        // "Delete…" at the foot of an edit page: light red, full width (docs/design.md).
        <Pressable
          role="button"
          aria-disabled={disabled}
          disabled={disabled}
          onPress={onDelete}
          testID="profile-delete"
          style={({ pressed }) => [styles.delete, { backgroundColor: ui.color("danger-fill") }, pressed && { opacity: PRESS_OPACITY }, disabled && { opacity: 0.4 }]}
        >
          <Text style={[text, styles.strong, { color: ui.color("danger") }]}>{COPY.delete}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** "Only these": the websites that open, each with its remove button, and a field to add another. */
function ProfileWebsites({ draft, edit, disabled }: { draft: ProfileDraft; edit: (next: (draft: ProfileDraft) => ProfileDraft) => void; disabled: boolean }) {
  const ui = useUI();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  // At large text the Add button goes under the field, which keeps the row's width (`STACK_AT`).
  const stacked = useLargeText();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const websites = profileWebsites(draft.settings);
  // The field's error sits right under it, before the Add button when that is stacked under the field too.
  const errorLine = error ? (
    <Text role="alert" style={[text, { color: ui.color("danger") }]} testID="profile-website-error">
      {error}
    </Text>
  ) : null;
  function add() {
    if (!typed.trim()) return;
    const added = addProfileWebsite(draft, typed);
    setError(added.error ?? "");
    if (added.error) return;
    edit((current) => addProfileWebsite(current, typed).draft);
    setTyped("");
  }
  return (
    <View style={styles.websites}>
      <Text style={[text, { color: ui.color("ink-2") }]}>{COPY.websites.onlyNote}</Text>
      {websites.length ? (
        <View role="list" testID="profile-websites">
          {websites.map((domain, index) => (
            <View
              key={domain}
              role="listitem"
              style={[styles.website, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.color("hairline") }]}
              testID={`profile-website-${domain}`}
            >
              <Text style={[styles.words, { fontFamily: MONO, fontSize: 14, lineHeight: 20, color: ui.color("ink") }]}>{domain}</Text>
              <Pressable
                role="button"
                aria-label={COPY.websites.remove(domain)}
                aria-disabled={disabled}
                disabled={disabled}
                onPress={() => edit((current) => removeProfileWebsite(current, domain))}
                style={({ pressed }) => [styles.remove, pressed && { opacity: PRESS_OPACITY }, disabled && { opacity: 0.4 }]}
              >
                <ui.Icon name="x" size={16} color={ui.color("danger")} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={stacked ? styles.addStack : styles.addRow}>
        <View style={stacked ? null : styles.words}>
          <ui.TextField
            label={COPY.websites.label}
            value={typed}
            onChange={(next) => {
              setTyped(next);
              setError("");
            }}
            onSubmit={add}
            placeholder={COPY.websites.placeholder}
            mono
            disabled={disabled}
            testID="profile-website-field"
          />
        </View>
        {stacked ? errorLine : null}
        <Button label={COPY.websites.add} kind="secondary" size="md" disabled={disabled || !typed.trim()} onPress={add} testID="profile-website-add" />
      </View>
      {!stacked ? errorLine : null}
      <Text style={[text, { color: ui.color("ink-3") }]}>{COPY.websites.hint}</Text>
    </View>
  );
}

/** How much a pick holds, or that it holds nothing yet; Apple hides which apps they are. */
export function PickedApps({ counts, none, elsewhere }: { counts: ScreenTimeCounts; none: string; elsewhere?: string }) {
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  if (!picked(counts)) {
    return (
      <Alert tone="warning" title={COPY.apps.noneTitle} role="status" testID="profile-no-apps">
        {none}
      </Alert>
    );
  }
  return (
    <View>
      <Text style={[text, styles.strong, { color: ui.color("ink") }]} testID="profile-counts">
        {countsText(counts)}
      </Text>
      {elsewhere ? <Text style={[text, { color: ui.color("ink-3") }]}>{elsewhere}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  rule: { flexDirection: "row", alignItems: "flex-start", gap: 12, minHeight: 44, paddingVertical: 12 },
  setting: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, paddingVertical: 12 },
  websites: { gap: 12 },
  website: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  remove: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  addRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  addStack: { gap: 8 },
  words: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "600" },
  delete: { minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 9, paddingHorizontal: 14 },
});
