"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { accessLabel } from "@/lib/agent-prompt";
import { type DeviceFilter, deviceFilterChoices, deviceFilterCopy, matchesDeviceFilter } from "@/lib/pair-device";
import type { PairedPhone } from "@/lib/types";

import { FilterChips } from "./FilterChips";

/**
 * The people and access a list of paired devices is narrowed to, from the devices it lists. A pick
 * whose last device has gone (revoked and removed, say) falls back to everyone, or any access.
 */
export function useDeviceFilter(phones: readonly PairedPhone[]) {
  const words = useWords();
  const [picked, setPicked] = useState<DeviceFilter>({ person: null, access: null });
  const choices = deviceFilterChoices(phones, words);
  const filter: DeviceFilter = {
    person: picked.person !== null && choices.people.some((person) => person.id === picked.person) ? picked.person : null,
    access: picked.access !== null && choices.access.includes(picked.access) ? picked.access : null,
  };
  const narrowed = filter.person !== null || filter.access !== null;
  return {
    choices,
    filter,
    setFilter: setPicked,
    /** For the card: whether a device shows, or undefined while nothing is picked. */
    matches: narrowed ? (phone: PairedPhone) => matchesDeviceFilter(phone, filter) : undefined,
  };
}

/** An access chip's id, part of its test ID, whatever the language shown. */
const CHIP_IDS = new Map([
  ["full", "Full access"], // not shown: part of a test ID
  ["rulesOnly", "Rules only"], // not shown: part of a test ID
  ["readOnly", "Read only"], // not shown: part of a test ID
  ["askOnly", "Asks only"], // not shown: part of a test ID
]);
const chipId = (access: string) => CHIP_IDS.get(access) ?? access;

/** Pair Device's and Pair FamilyFi Me's chips, the Rules page's kind: a row of people, a row of access. A row with one choice is left out. */
export function DeviceFilters({ choices, filter, onChange }: { choices: ReturnType<typeof deviceFilterChoices>; filter: DeviceFilter; onChange: (filter: DeviceFilter) => void }) {
  const words = useWords();
  if (!choices.people.length && !choices.access.length) return null;
  const copy = deviceFilterCopy(words);
  return (
    <View style={styles.rows} testID="device-filters">
      {choices.people.length ? (
        <FilterChips
          label={copy.peopleLabel}
          chips={[{ id: null, label: copy.everyone }, ...choices.people.map((person) => ({ id: person.id, label: person.name }))]}
          selected={filter.person}
          onSelect={(person) => onChange({ ...filter, person })}
          testID="device-person"
        />
      ) : null}
      {choices.access.length ? (
        <FilterChips
          label={copy.accessLabel}
          chips={[{ id: null, label: copy.anyAccess }, ...choices.access.map((access) => ({ id: chipId(access), label: accessLabel(access, words) }))]}
          selected={filter.access === null ? null : chipId(filter.access)}
          onSelect={(id) => onChange({ ...filter, access: choices.access.find((access) => chipId(access) === id) ?? null })}
          testID="device-access"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 8 },
});
