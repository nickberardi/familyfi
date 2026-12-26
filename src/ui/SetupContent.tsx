"use client";

import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import { setupCopy, SKIPPABLE_SETUP_STEPS, type SetupStepId, type SetupStepState, type SetupStepView } from "@/lib/setup-steps";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { CardHead, Fold, Row } from "./CheckupContent";
import { useUI } from "./UIContext";

/** A phone's controls are 44pt tall; the web's anchor and `md` button are their own targets. */
const PHONE = Platform.OS !== "web";
/** The space inside a button beside its label (`Button`), at the size used here. */
const SKIP_INSET = PHONE ? 16 : 14;

export type SetupRow = { id: SetupStepId; state: SetupStepState; view: SetupStepView };

/**
 * The Setup page's card, on the web and in the app: each step still to do as a Checkup-style row
 * with its one action and, where it may be skipped, Skip; the steps done or skipped fold away under
 * one line, as Checkup's passed checks do.
 */
export function SetupCard({
  rows,
  disabled = false,
  saving = false,
  onSave,
  onSkip,
}: {
  rows: SetupRow[];
  disabled?: boolean;
  /** The time zone is being saved. */
  saving?: boolean;
  onSave: (body: { timezone: string }) => void;
  onSkip: (id: SetupStepId) => void;
}) {
  const ui = useUI();
  const COPY = setupCopy(useWords());
  const [showDone, setShowDone] = useState(false);
  const open = rows.filter((row) => row.state === "todo");
  const finished = rows.filter((row) => row.state !== "todo");
  const done = finished.filter((row) => row.state === "done").length;
  const body = [styles.body, { fontFamily: ui.font }];
  const action = [styles.action, { fontFamily: ui.font, color: ui.color("accent") }];
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("hairline-card") }]} testID="setup-steps">
      <CardHead
        title={COPY.card}
        // Once nothing is left, the success Alert above says so instead, and the fold what was done or skipped.
        sub={open.length ? COPY.intro : undefined}
        trailing={open.length ? <Text style={[body, { color: ui.color("ink-3") }]}>{COPY.count(done, rows.length)}</Text> : undefined}
      />
      {open.map(({ id, view }) => (
        <Row key={id} icon={view.icon} testID={`setup-step-${id}`}>
          <View style={styles.grow}>
            <Text style={[styles.title, { fontFamily: ui.font, color: ui.color("ink") }]}>{view.title}</Text>
            <Text style={[body, { color: ui.color("ink-2") }]}>{view.body}</Text>
            <View style={styles.actions}>
              {"save" in view.action ? (
                <Button
                  label={view.action.label}
                  size={PHONE ? "lg" : "md"}
                  busy={saving}
                  disabled={disabled}
                  onPress={() => "save" in view.action && onSave(view.action.save)}
                  testID={`setup-action-${id}`}
                />
              ) : (
                <ui.Link href={view.action.href} testID={`setup-action-${id}`}>
                  <Text style={[action, styles.target]}>{view.action.label}</Text>
                </ui.Link>
              )}
              {SKIPPABLE_SETUP_STEPS.includes(id) ? (
                <Button
                  kind="quiet"
                  size={PHONE ? "lg" : "md"}
                  label={COPY.skip}
                  accessibilityLabel={COPY.skipNamed(view.title)}
                  disabled={disabled}
                  onPress={() => onSkip(id)}
                  testID={`setup-skip-${id}`}
                  style={styles.skip}
                />
              ) : null}
            </View>
          </View>
        </Row>
      ))}
      {finished.length ? (
        <>
          <Fold icon="check-circle" label={COPY.doneCount(done, finished.length - done)} open={showDone} onPress={() => setShowDone(!showDone)} testID="setup-done" />
          {showDone ? (
            <View style={styles.doneList}>
              {finished.map(({ id, state, view }) => (
                <Text key={id} style={[body, { color: ui.color("ink-2") }]} testID={`setup-finished-${id}`}>
                  {state === "skipped" ? `${view.title} · ${COPY.skipped}` : `✓ ${view.done}`}
                </Text>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/** What Setup says once its last step is done while it is open: a success Alert, and the way to Family. */
export function SetupDone({ onOpenFamily }: { onOpenFamily: () => void }) {
  const COPY = setupCopy(useWords());
  return (
    <Alert tone="success" title={COPY.allDone.title} action={{ label: COPY.allDone.action, onPress: onOpenFamily, testID: "setup-open-family" }} testID="setup-all-done">
      {COPY.allDone.body}
    </Alert>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 14, lineHeight: 20 },
  action: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  // A link as tall as the Button beside it: 44pt on a phone, the web's 36px `md` (20 of text and the rest padding).
  target: { paddingVertical: PHONE ? 12 : 8 },
  actions: { marginTop: 8, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16 + SKIP_INSET, rowGap: 4 },
  // Its words, not its empty padding, line up with the link when it goes under it.
  skip: { marginLeft: -SKIP_INSET },
  doneList: { gap: 4, paddingHorizontal: 16, paddingBottom: 12 },
});
