/**
 * Adding, editing and deleting a group, as every client asks for it: what the new-group sheet and
 * the group detail say, when a draft may be sent, and what it sends (`POST /groups`, `PUT
 * /groups/{id}`). The writes themselves are in `group-writes.ts`.
 */
import { linkParts } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";
import type { Account, Group } from "./types";
import { blockButtonChoice } from "./group-actions";
import { groupScopedRules, type Rule } from "./rules";
import { roleLabel } from "./display";

export type FamilyRole = "child" | "teen" | "adult";
export type GroupKind = Group["kind"];

export function familyRoles(words: Words = ENGLISH): readonly { value: FamilyRole; label: string }[] {
  return (["child", "teen", "adult"] as const).map((value) => ({ value, label: roleLabel(value, words) }));
}

/** A monogram is up to four capitals, e.g. TV or PC. */
export const MONOGRAM_MAX = 4;
export function normalizeMonogram(value: string): string {
  return value.toUpperCase().slice(0, MONOGRAM_MAX);
}

/** The new-group sheet's words, for a family member or a Things group. */
export function newGroupCopy(kind: GroupKind, { t }: Words = ENGLISH) {
  const shared = { monogramLabel: t("groups.newMonogram"), cancel: t("groups.cancel") } as const;
  return kind === "family"
    ? ({
        ...shared,
        title: t("groups.newPersonTitle"),
        body: t("groups.newPersonBody"),
        namePlaceholder: t("groups.newPersonPlaceholder"),
        create: t("groups.newPersonCreate"),
        failed: t("groups.newPersonFailed"),
      } as const)
    : ({
        ...shared,
        title: t("groups.newGroupTitle"),
        body: t("groups.newGroupBody"),
        namePlaceholder: t("groups.newGroupPlaceholder"),
        create: t("groups.newGroupCreate"),
        failed: t("groups.newGroupFailed"),
      } as const);
}

/** The notice after adding a group. */
export function groupAddedNotice(name: string, { t }: Words = ENGLISH): string {
  return t("groups.newAdded", { name });
}

export type NewGroupDraft = { kind: GroupKind; name: string; familyRole: FamilyRole; monogram: string };

/** The body `POST /groups` takes for a draft, or null while it has no name. */
export function newGroupBody(draft: NewGroupDraft) {
  const name = draft.name.trim();
  if (!name) return null;
  const monogram = draft.monogram.trim();
  return {
    kind: draft.kind,
    name,
    familyRole: draft.kind === "family" ? draft.familyRole : undefined,
    monogram: draft.kind === "things" && monogram ? monogram : undefined,
  };
}

/** The monogram a new Things group would get with none typed: its name's first two letters. */
export function monogramPlaceholder(name: string, { t }: Words = ENGLISH): string {
  return name.trim().slice(0, 2).toUpperCase() || t("groups.newMonogramPlaceholder");
}

/** `blockButtonRuleId`: the rule the card's Block button blocks, or "" for all internet; absent leaves it as it is. */
/** `kidsCanAsk` is a Things group's alone: whether children with FamilyFi Me see it and ask about it. */
export type GroupEditDraft = { name: string; familyRole: FamilyRole; monogram: string; blockButtonRuleId?: string; kidsCanAsk?: boolean };

export function groupEditDraft(group: Group): GroupEditDraft {
  return {
    name: group.name,
    familyRole: group.familyRole ?? "child",
    monogram: group.monogram ?? "",
    blockButtonRuleId: group.blockButtonRuleId ?? "",
    ...(group.kind === "things" ? { kidsCanAsk: group.kidsCanAsk ?? false } : {}),
  };
}

/**
 * The Block button default's choices: all internet, then each of the group's own category, app or
 * website rules by its own name, since one rule can block several categories. Only all internet
 * when it has none, and then the setting is not shown.
 */
export function blockButtonChoices(group: Pick<Group, "id">, rules: Rule[], { t }: Words = ENGLISH): { value: string; label: string }[] {
  const own = groupScopedRules(rules, group.id)
    .filter(blockButtonChoice)
    .map((rule) => ({ value: rule.id, label: rule.name }));
  return [{ value: "", label: t("groups.editBlockButtonAll") }, ...own];
}

/**
 * A family member with their own login stays an adult: logins belong to adults, so while one
 * is linked to this group its role cannot change.
 */
export function roleLocked(group: Pick<Group, "id">, accounts: readonly Pick<Account, "recovery" | "groupId">[]): boolean {
  return accounts.some((account) => !account.recovery && account.groupId === group.id);
}

/** The body `PUT /groups/{id}` takes for an edit, or null when there is nothing (valid) to save. */
export function groupEditBody(group: Group, draft: GroupEditDraft) {
  const name = draft.name.trim();
  if (!name) return null;
  // Sent only when it changes, so a client that does not show the setting never clears it.
  const blockButtonRuleId = draft.blockButtonRuleId === undefined ? (group.blockButtonRuleId ?? null) : draft.blockButtonRuleId || null;
  const button = blockButtonRuleId === (group.blockButtonRuleId ?? null) ? {} : { blockButtonRuleId };
  if (group.kind === "family") {
    if (name === group.name && draft.familyRole === group.familyRole && !("blockButtonRuleId" in button)) return null;
    return { name, familyRole: draft.familyRole, ...button };
  }
  const monogram = draft.monogram.trim() || null;
  // Like the Block button, sent only when it changes.
  const sharing = draft.kidsCanAsk === undefined || draft.kidsCanAsk === (group.kidsCanAsk ?? false) ? {} : { kidsCanAsk: draft.kidsCanAsk };
  if (name === group.name && monogram === (group.monogram ?? null) && !("blockButtonRuleId" in button) && !("kidsCanAsk" in sharing)) return null;
  return { name, monogram, ...button, ...sharing };
}

/** Whether a group with no devices is told its rules cannot apply until it has one. */
export function rulesNeedDevice(group: Pick<Group, "internetRuleIds" | "suspension">): boolean {
  return group.internetRuleIds.length > 0 || group.suspension.active;
}

/** The group detail's words. */
export function groupDetailCopy({ t }: Words = ENGLISH) {
  return {
    edit: t("groups.detailEdit"),
    name: t("groups.detailName"),
    role: t("groups.detailRole"),
    monogram: t("groups.detailMonogram"),
    save: t("groups.save"),
    saving: t("groups.saving"),
    roleLocked: t("groups.detailRoleLocked"),
    currentState: t("groups.detailCurrentState"),
    /** The devices card's title: a person's devices are assigned to them, a things group holds its own. */
    devices: { family: t("groups.detailDevicesFamily"), things: t("groups.detailDevicesThings") },
    assignDevices: t("groups.detailAssignDevices"),
    deviceColumns: { device: t("devices.columnDevice"), address: t("devices.rowIp"), hardware: t("devices.rowMac") },
    noDevices: t("groups.detailNoDevices"),
    /** After "No devices assigned." when the group has rules or a pause: the words before, in and after the link to assign one. */
    rulesNeedDevice: linkParts(t("groups.detailRulesNeedDevice")),
    delete: t("groups.deleteConfirm"),
    notFound: t("groups.detailNotFound"),
    notFoundTitle: t("groups.detailNotFoundTitle"),
    notFoundLine: t("groups.detailNotFoundLine"),
  } as const;
}

/** The group detail header's line under the name: a person's role, or what a things group is. */
export function groupDetailSub(group: Pick<Group, "kind" | "familyRole">, words: Words = ENGLISH): string {
  if (group.kind === "things") return words.t("groups.detailSubThings");
  return roleLabel(group.familyRole, words) || words.t("groups.detailSubFamily");
}

/** How a group's category checks reach DNS: the household's way, or its own DNS-over-HTTPS endpoint. */
export type GroupDohMode = "default" | "custom";

/** The Edit sheet's draft: the group's fields and its DNS-over-HTTPS choice. */
export type GroupEditSheetDraft = GroupEditDraft & { doh: GroupDohMode; url: string };

export function groupEditSheetDraft(group: Group): GroupEditSheetDraft {
  const url = group.dohOverrideUrl ?? "";
  return { ...groupEditDraft(group), doh: url ? "custom" : "default", url };
}

/** The Edit sheet's words, from the design's "Edit <name>" modal. */
export function groupEditCopy({ t }: Words = ENGLISH) {
  return {
    open: t("groups.detailEdit"),
    title: (name: string) => t("groups.editTitle", { name }),
    blockButton: t("groups.editBlockButton"),
    blockButtonAll: t("groups.editBlockButtonAll"),
    kidsCanAsk: t("groups.editKidsCanAsk"),
    kidsCanAskHelp: (name: string) => t("groups.editKidsCanAskHelp", { name }),
    blockButtonHelp: (name: string) => t("groups.editBlockButtonHelp", { name }),
    doh: t("groups.editDoh"),
    dohModes: [
      { value: "default", label: t("groups.editDohDefault") },
      { value: "custom", label: t("groups.editDohCustom") },
    ] as readonly { value: GroupDohMode; label: string }[],
    url: t("groups.editUrl"),
    urlPlaceholder: "https://dns.example.com/dns-query/profile",
    demoLocked: t("groups.editDemoLocked"),
    delete: t("groups.editDelete"),
    cancel: t("groups.cancel"),
    save: t("groups.save"),
    saving: t("groups.saving"),
    saved: (name: string) => t("groups.editSaved", { name }),
  } as const;
}

/** What stops the Edit sheet saving, in the design's words, or null when it may. */
export function groupEditError(draft: Pick<GroupEditSheetDraft, "name" | "doh" | "url">, { t }: Words = ENGLISH): string | null {
  if (!draft.name.trim()) return t("groups.editNoName");
  if (draft.doh !== "custom") return null;
  const url = draft.url.trim();
  if (!url) return t("groups.editNoUrl");
  if (!/^https:\/\/\S+/i.test(url)) return t("groups.editUrlScheme");
  return null;
}

/** The resolver call a draft needs (`PUT` or `DELETE /groups/{id}/resolver`), if its DNS choice changed. */
export type GroupResolverEdit = { kind: "none" } | { kind: "set"; url: string } | { kind: "clear" };

export function groupResolverEdit(current: string | null | undefined, draft: Pick<GroupEditSheetDraft, "doh" | "url">): GroupResolverEdit {
  if (draft.doh === "default") return current ? { kind: "clear" } : { kind: "none" };
  const url = draft.url.trim();
  return url && url !== current ? { kind: "set", url } : { kind: "none" };
}

/** The rules that cover this group alone, which the server deletes with it; built-in rules only lose the group. */
export function rulesOnlyFor(group: Pick<Group, "id">, rules: readonly (Pick<Rule, "scope"> & Partial<Pick<Rule, "groupIds" | "builtIn">>)[]): number {
  return rules.filter((rule) => !rule.builtIn && rule.scope === "group" && (rule.groupIds ?? []).length > 0 && (rule.groupIds ?? []).every((id) => id === group.id)).length;
}

/**
 * What deleting a group does, before the person confirms it. Given how many rules cover it alone
 * (`rulesOnlyFor`), it names them; without the count it says it in general.
 */
export function deleteGroupConfirm({ name }: Pick<Group, "name">, ownRules?: number, { t }: Words = ENGLISH) {
  const body =
    ownRules === undefined
      ? t("groups.deleteBody", { name })
      : ownRules === 0
        ? t("groups.deleteBodyNoRules")
        : t("groups.deleteBodyRules", { count: ownRules, name });
  return {
    title: t("groups.deleteTitle", { name }),
    body,
    confirm: t("groups.deleteConfirm"),
    cancel: t("groups.cancel"),
  } as const;
}
