"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { ApiRequest } from "@/lib/api-client";
import { suggestedMonogramFor } from "@/lib/upstream";
import { categoriesCopy, createCategory } from "@/lib/upstream-writes";

import { FormField } from "./FormField";
import { DialogFooter, DialogHeader } from "./DialogParts";
import { useUI } from "./UIContext";


/**
 * A custom category: report-only by construction, since there is no DPI id to give it. The monogram
 * is typed rather than picked from icons, because a household can invent a category with no artwork.
 */
export function NewCategoryForm({
  request,
  enabled = true,
  onCreated,
  onDone,
}: {
  request: ApiRequest;
  /** False while the household is stale, so nothing is sent. */
  enabled?: boolean;
  onCreated: () => void;
  onDone: () => void;
}) {
  const ui = useUI();
  const copy = categoriesCopy(useWords()).create;
  const [label, setLabel] = useState("");
  const [monogram, setMonogram] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = label.trim();
  const canCreate = enabled && !busy && trimmed.length > 0;

  async function create() {
    if (!canCreate) return;
    setBusy(true);
    setError("");
    try {
      await createCategory(request, trimmed, monogram);
      onCreated();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View testID="new-category-form">
      <DialogHeader title={copy.title} body={copy.body} titleId="new-category-title" />
      <View style={styles.fields}>
        <FormField label={copy.name}>
          <ui.TextField label={copy.nameLabel} value={label} onChange={setLabel} placeholder={copy.namePlaceholder} onSubmit={() => void create()} autoFocus testID="new-category-name" />
        </FormField>
        <FormField label={copy.monogram}>
          <ui.TextField
            label={copy.monogramLabel}
            value={monogram}
            onChange={(value) => setMonogram(value.toUpperCase())}
            placeholder={trimmed ? suggestedMonogramFor(trimmed) : copy.monogramPlaceholder}
            maxLength={4}
            onSubmit={() => void create()}
            capitals
            testID="new-category-monogram"
          />
        </FormField>
        {error ? <Text style={[styles.error, { fontFamily: ui.font, color: ui.color("danger") }]}>{error}</Text> : null}
      </View>
      <DialogFooter
        cancelLabel={copy.cancel}
        onCancel={onDone}
        cancelTestID="new-category-cancel"
        actions={[{ label: copy.create, onPress: () => void create(), disabled: !canCreate, busy, testID: "new-category-create" }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 14, paddingHorizontal: 18, paddingVertical: 14 },
  error: { margin: 0, fontSize: 14, lineHeight: 20 },
});
