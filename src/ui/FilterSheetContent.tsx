"use client";

import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { filterSheetCopy } from "@/lib/filter-sheet";

import { DialogHeader } from "./DialogParts";
import { useUI } from "./UIContext";

/**
 * What a category's or app rule's sheet says (`src/lib/filter-sheet.ts`), shared by every client
 * inside its own sheet: the title, the words and the measured results (the app draws the title and
 * words with its own sheet header, `header={false}`). Each platform draws the
 * sheet's choices (`copy.choices`) and Cancel under it as its Block and Pause sheets do.
 */
export function FilterSheetContent({
  copy,
  error,
  note,
  details,
  header = true,
}: {
  copy: ReturnType<typeof filterSheetCopy>;
  error: string;
  /** A line under the words, such as why the choices are disabled. */
  note?: string;
  /** The measured results by network. */
  details?: ReactNode;
  /** False where the platform draws the title and words with its own sheet header (the app). */
  header?: boolean;
}) {
  const ui = useUI();
  const text = { fontFamily: ui.font, fontSize: 14, lineHeight: 20 };
  return (
    <View testID="filter-sheet">
      {header ? (
        <DialogHeader
          title={copy.heading}
          body={copy.body}
          titleId="filter-sheet-title"
        />
      ) : null}
      {copy.windows.length || details || note || error ? (
        <View style={styles.content}>
          {copy.windows.length ? (
            <View role="list">
              {/* A rule's windows in order; two can read the same, so the position is the key. */}
              {copy.windows.map((line, index) => (
                <Text
                  key={index}
                  role="listitem"
                  style={[text, { color: ui.color("ink-2") }]}
                >
                  {line}
                </Text>
              ))}
            </View>
          ) : null}
          {details}
          {note ? (
            <Text style={[text, { color: ui.color("ink-2") }]}>{note}</Text>
          ) : null}
          {error ? (
            <Text style={[text, { color: ui.color("danger") }]}>{error}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: 10, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 10 },
});
