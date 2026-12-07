"use client";

import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { filterSheetCopy } from "@/lib/filter-sheet";

import { Button } from "./Button";
import { DialogHeader } from "./DialogParts";
import { useUI } from "./UIContext";

/**
 * What a category's or app rule's sheet says and offers (`src/lib/filter-sheet.ts`), shared by
 * every client inside its own sheet. Its links go through the platform's `Link`; the measured
 * results come in as a slot.
 */
export function FilterSheetContent({
  copy,
  busy,
  disabled = false,
  error,
  note,
  details,
  editHref,
  websitesHref,
  onAction,
  onCancel,
}: {
  copy: ReturnType<typeof filterSheetCopy>;
  busy: boolean;
  /** True while the household is stale, so nothing is sent. */
  disabled?: boolean;
  error: string;
  /** A line under the words, such as why the button is disabled. */
  note?: string;
  /** The measured results by network. */
  details?: ReactNode;
  /** Where "Edit rule and schedule" or "On a schedule…" goes (`filterEditHref`). */
  editHref?: string;
  /** Where "Block its websites" goes (`filterWebsitesHref`), for a category UniFi cannot block. */
  websitesHref?: string;
  onAction: () => void;
  onCancel: () => void;
}) {
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  const turnOff = copy.action === "turnOff";
  const off = busy || disabled;
  /** A link drawn as the primary button: the web's Link or the platform's route. */
  const linkButton = (href: string, label: string, testID: string) => (
    <ui.Link href={href} onNavigate={onCancel} testID={testID}>
      <View style={[styles.linkButton, { backgroundColor: ui.color("accent") }]}>
        <Text style={[text, styles.strong, { color: ui.color("ink-on-fill") }]}>{label}</Text>
      </View>
    </ui.Link>
  );
  return (
    <View testID="filter-sheet">
      <DialogHeader title={copy.heading} body={copy.body} titleId="filter-sheet-title" />
      <View style={styles.content}>
        {copy.windows.length ? (
          <View role="list">
            {/* A rule's windows in order; two can read the same, so the position is the key. */}
            {copy.windows.map((line, index) => (
              <Text key={index} role="listitem" style={[text, { color: ui.color("ink-2") }]}>
                {line}
              </Text>
            ))}
          </View>
        ) : null}
        {details}
        {note ? <Text style={[text, { color: ui.color("ink-2") }]}>{note}</Text> : null}
        {error ? <Text style={[text, { color: ui.color("danger") }]}>{error}</Text> : null}
      </View>
      {/* One row: the other way to go on as accent text on the left, as an edit dialog's Delete… sits
          there, then Cancel and the main action at the right. Too narrow, the right pair wraps under it. */}
      <View style={styles.footer}>
        {copy.action !== "websites" && editHref && copy.editLabel ? (
          <ui.Link href={editHref} onNavigate={onCancel} testID="filter-sheet-edit">
            <View style={styles.leading}>
              <Text style={[text, styles.strong, { color: ui.color("accent") }]}>{copy.editLabel}</Text>
            </View>
          </ui.Link>
        ) : null}
        <View style={styles.actions}>
          <Button size="md" kind="cancel" label={copy.cancel} onPress={onCancel} testID="filter-sheet-cancel" />
          {copy.action === "websites" ? (
            websitesHref ? linkButton(websitesHref, copy.actionLabel, "filter-sheet-websites") : null
          ) : (
            <Button size="md" kind={turnOff ? "destructive" : "primary"} label={copy.actionLabel} onPress={onAction} disabled={off} testID="filter-sheet-action" />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: 10, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 10 },
  strong: { fontWeight: "600", textAlign: "center" },
  linkButton: { borderRadius: 9, paddingVertical: 7, paddingHorizontal: 14, minHeight: 36, alignItems: "center", justifyContent: "center" },
  footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4, paddingHorizontal: 18, paddingTop: 4, paddingBottom: 18 },
  leading: { minHeight: 36, justifyContent: "center" },
  actions: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" },
});
