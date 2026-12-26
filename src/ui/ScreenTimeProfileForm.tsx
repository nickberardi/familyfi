"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ruleWhenLines } from "@/lib/rule-list";
import type { Rule } from "@/lib/rules";
import {
  MAX_PROFILE_NAME,
  countsText,
  draftCounts,
  noAppsYet,
  picked,
  screenTimeCopy,
  toggleProfileRule,
  type PickApps,
  type ProfileDraft,
  type ScreenTimeCounts,
  type ScreenTimeProfile,
} from "@/lib/screen-time-profiles";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { EditorSection } from "./EditorSection";
import { RuleNameField } from "./RuleNameField";
import { Tick } from "./Tick";
import { PRESS_OPACITY, useUI } from "./UIContext";

/**
 * A Screen Time profile's page, shared by every client: its name, what it does, its apps and the
 * rules that turn it on. Only an iPhone or iPad can open Apple's app picker (`pickApps`); the web
 * and Android show how much is picked and where to change it. Save belongs to the page around it.
 */
export function ScreenTimeProfileForm({
  draft,
  saved,
  childName,
  rules,
  others,
  error,
  edit,
  pickApps,
  onDelete,
  disabled = false,
}: {
  draft: ProfileDraft;
  /** The saved profile, with its pick when the page can open Apple's picker; null for a new one. */
  saved: ScreenTimeProfile | null;
  childName: string;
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
  const words = useWords();
  const copy = screenTimeCopy(words).profile;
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

      <EditorSection title={copy.name.title} note={copy.name.note(childName)}>
        <RuleNameField label={copy.name.label}>
          <ui.TextField
            label={copy.name.label}
            value={draft.name}
            onChange={(name) => edit((current) => ({ ...current, name }))}
            placeholder={copy.name.placeholder}
            maxLength={MAX_PROFILE_NAME}
            disabled={disabled}
            testID="profile-name"
          />
        </RuleNameField>
      </EditorSection>

      <EditorSection title={copy.mode.title} note={draft.mode === "block" ? copy.mode.blockNote : copy.mode.allowOnlyNote}>
        <ui.Segmented
          name={copy.mode.title}
          value={draft.mode}
          segments={[
            { value: "block", label: copy.mode.block },
            { value: "allowOnly", label: copy.mode.allowOnly },
          ]}
          onChange={(mode) => edit((current) => ({ ...current, mode: mode as ProfileDraft["mode"] }))}
          disabled={disabled}
          testID="profile-mode"
        />
      </EditorSection>

      <EditorSection title={copy.apps.title} note={pickApps ? copy.apps.noteApple(childName) : copy.apps.noteElsewhere(childName)}>
        <PickedApps
          counts={counts}
          none={pickApps ? copy.apps.noneApple : saved ? copy.apps.noneElsewhere : copy.apps.noneNew}
          elsewhere={pickApps ? undefined : copy.apps.elsewhere}
        />
        {pickApps ? (
          <Button
            label={picked(counts) ? copy.apps.change : copy.apps.choose}
            kind={picked(counts) ? "secondary" : "primary"}
            disabled={disabled}
            onPress={() => {
              void pickApps(copy.apps.pickerTitle(draft.name.trim()), draft.pick?.selection ?? saved?.selection ?? null).then((pick) => {
                if (pick) edit((current) => ({ ...current, pick }));
              });
            }}
            testID="profile-choose-apps"
          />
        ) : null}
      </EditorSection>

      <EditorSection title={copy.when.title} note={copy.when.note(childName)}>
        {rules.length === 0 ? <Text style={[text, { color: ui.color("ink-2") }]}>{copy.when.none(childName)}</Text> : null}
        <View>
          {rules.map((rule, index) => {
            const on = draft.ruleIds.includes(rule.id);
            const other = on ? undefined : others.find((profile) => profile.ruleIds.includes(rule.id));
            const when = ruleWhenLines(rule, words)
              .map((line) => (line.days ? words.t("child.profileRuleDays", { days: line.days, times: line.times }) : line.times))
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
                  {other ? <Text style={[text, { color: ui.color("ink-3") }]}>{copy.when.onOther(other.name)}</Text> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </EditorSection>

      <Text style={[text, { color: ui.color("ink-3") }]}>{copy.quiet(childName)}</Text>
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
          <Text style={[text, styles.strong, { color: ui.color("danger") }]}>{copy.delete}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** How much a pick holds, or that it holds nothing yet; Apple hides which apps they are. */
export function PickedApps({ counts, none, elsewhere }: { counts: ScreenTimeCounts; none: string; elsewhere?: string }) {
  const words = useWords();
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  if (!picked(counts)) {
    return (
      <Alert tone="warning" title={noAppsYet(words)} role="status" testID="profile-no-apps">
        {none}
      </Alert>
    );
  }
  return (
    <View>
      <Text style={[text, styles.strong, { color: ui.color("ink") }]} testID="profile-counts">
        {countsText(counts, words)}
      </Text>
      {elsewhere ? <Text style={[text, { color: ui.color("ink-3") }]}>{elsewhere}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  rule: { flexDirection: "row", alignItems: "flex-start", gap: 12, minHeight: 44, paddingVertical: 12 },
  words: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "600" },
  delete: { minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 9, paddingHorizontal: 14 },
});
