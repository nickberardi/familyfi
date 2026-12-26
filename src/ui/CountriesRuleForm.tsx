"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  countriesEditorCopy,
  resetRecommendedCountries,
  pickedCountries,
  searchCountries,
  toggleCountry,
  type CountriesDraft,
} from "@/lib/countries-editor";
import type { RuleWrite } from "@/lib/rule-writes";
import type { Group } from "@/lib/types";

import { Alert } from "./Alert";
import { Chip, ChipGroup } from "./Chips";
import { EditorSection } from "./EditorSection";
import { RuleAppliesTo } from "./RuleAppliesTo";
import { RuleWritesList } from "./RuleEditorForm";
import { PRESS_OPACITY, useUI } from "./UIContext";

type Edit = (next: (draft: CountriesDraft) => CountriesDraft) => void;

/**
 * The Block countries editor's form, shared by every client: its switch, the countries it blocks,
 * what it applies to, picked as for any rule, and what saving writes. Each client wraps it in its own page or sheet with the save action.
 */
export function CountriesRuleForm({
  draft,
  groups,
  networks,
  error,
  writes,
  disabled = false,
  edit,
}: {
  draft: CountriesDraft;
  groups: Pick<Group, "id" | "name">[];
  /** The networks FamilyFi manages (`managedNetworks`), which it can cover whole. */
  networks: { id: string; name: string }[];
  error: string;
  /** What saving writes (`countriesWrites`), shown last as on every rule editor. */
  writes?: RuleWrite[];
  disabled?: boolean;
  edit: Edit;
}) {
  const words = useWords();
  const copy = countriesEditorCopy(words);
  const ui = useUI();
  const [query, setQuery] = useState("");
  const matches = searchCountries(query, draft.countries, undefined, words);
  const note = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("ink-2") };

  function add(code: string) {
    edit((current) => toggleCountry(current, code));
    setQuery("");
  }

  return (
    <View style={styles.form}>
      {error ? (
        <Alert tone="danger" role="alert" testID="countries-error">
          {error}
        </Alert>
      ) : null}

      <EditorSection title={copy.status.title} note={copy.status.note}>
        <View style={styles.row}>
          <Text style={[styles.label, { fontFamily: ui.font, color: ui.color("ink") }]}>{copy.status.label}</Text>
          <ui.Toggle label={copy.status.label} on={draft.enabled} onToggle={() => edit((current) => ({ ...current, enabled: !current.enabled }))} disabled={disabled} testID="countries-enabled" />
        </View>
      </EditorSection>

      <EditorSection title={copy.countries.title} note={copy.countries.note}>
        <ChipGroup label={copy.countries.label}>
          {pickedCountries(draft, words).map((country) => (
            <Chip key={country.code} on onPress={() => edit((current) => toggleCountry(current, country.code))} disabled={disabled} testID={`countries-picked-${country.code}`}>
              {country.name}
            </Chip>
          ))}
        </ChipGroup>
        <ui.TextField
          label={copy.countries.search}
          value={query}
          onChange={setQuery}
          onSubmit={() => matches[0] && add(matches[0].code)}
          placeholder={copy.countries.placeholder}
          disabled={disabled}
          testID="countries-search"
        />
        {query.trim() ? (
          matches.length ? (
            <ChipGroup label={copy.countries.search}>
              {matches.map((country) => (
                <Chip key={country.code} on={false} onPress={() => add(country.code)} disabled={disabled} testID={`countries-add-${country.code}`}>
                  {country.name}
                </Chip>
              ))}
            </ChipGroup>
          ) : (
            <Text style={note}>{copy.countries.noMatch}</Text>
          )
        ) : null}
        <Pressable
          role="button"
          aria-disabled={disabled}
          disabled={disabled}
          onPress={() => edit(resetRecommendedCountries)}
          testID="countries-recommended"
          style={({ pressed }) => [styles.textButton, disabled && { opacity: 0.4 }, pressed && !disabled && { opacity: PRESS_OPACITY }]}
        >
          <Text style={[styles.label, { fontFamily: ui.font, color: ui.color("accent") }]}>{copy.countries.recommended}</Text>
        </Pressable>
      </EditorSection>

      <RuleAppliesTo draft={draft} groups={groups} networks={networks} edit={edit} note={copy.appliesTo.note} disabled={disabled} testID="countries" />

      {writes ? (
        <EditorSection title={copy.writes.title} note={copy.writes.note}>
          {writes.length ? <RuleWritesList writes={writes} /> : <Text style={note}>{copy.writes.none}</Text>}
        </EditorSection>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 16 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  textButton: { alignSelf: "flex-start" },
});
