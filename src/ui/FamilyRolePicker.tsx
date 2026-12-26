"use client";

import { useWords } from "@/i18n/WordsProvider";
import { familyRoles } from "@/lib/group-form";
import type { FAMILY_ROLE_CHOICES } from "@/lib/settings-copy";
import type { Group } from "@/lib/types";

import { useUI } from "./UIContext";

type Role = (typeof FAMILY_ROLE_CHOICES)[number];

/** A family member's role in Household, as the platform's own segmented control. */
export function FamilyRolePicker({
  group,
  locked,
  onChange,
  disabled,
}: {
  group: Pick<Group, "id" | "name" | "familyRole">;
  /** A member with a personal login stays an adult. */
  locked: boolean;
  onChange: (role: Role) => void;
  disabled?: boolean;
}) {
  const ui = useUI();
  const words = useWords();
  return (
    <ui.Segmented
      name={words.t("settings.householdRole", { name: group.name })}
      value={group.familyRole ?? ""}
      segments={familyRoles(words).map(({ value, label }) => ({ value, label, disabled: locked && value !== "adult" }))}
      onChange={(next) => next !== group.familyRole && onChange(next as Role)}
      disabled={disabled}
      fit
      testID={`role-${group.id}`}
    />
  );
}
