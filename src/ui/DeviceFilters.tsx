"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { DEVICE_FILTER_COPY as COPY, type DeviceFilter, deviceFilterChoices, matchesDeviceFilter } from "@/lib/pair-device";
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

/** Pair Device's and Pair FamilyFi Me's chips, the Rules page's kind: a row of people, a row of access. A row with one choice is left out. */
export function DeviceFilters({ choices, filter, onChange }: { choices: ReturnType<typeof deviceFilterChoices>; filter: DeviceFilter; onChange: (filter: DeviceFilter) => void }) {
  if (!choices.people.length && !choices.access.length) return null;
  return (
    <View style={styles.rows} testID="device-filters">
      {choices.people.length ? (
        <FilterChips
          label={COPY.peopleLabel}
          chips={[{ id: null, label: COPY.everyone }, ...choices.people.map((person) => ({ id: person.id, label: person.name }))]}
          selected={filter.person}
          onSelect={(person) => onChange({ ...filter, person })}
          testID="device-person"
        />
      ) : null}
      {choices.access.length ? (
        <FilterChips
          label={COPY.accessLabel}
          chips={[{ id: null, label: COPY.anyAccess }, ...choices.access.map((label) => ({ id: label, label }))]}
          selected={filter.access}
          onSelect={(access) => onChange({ ...filter, access })}
          testID="device-access"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 8 },
});
