import type { Group } from "./types";

/**
 * The Family and Things pages' heading: the title, and the line under it. On Family it names who
 * is blocked, who is in a no-internet window and whose card reads Limited (a rule blocks part of
 * their internet, `limited` holds their group ids), or says everyone is online.
 */
export function groupPageTitle(kind: Group["kind"]): string {
  return kind === "family" ? "Family" : "Things";
}

export function groupPageSummary(kind: Group["kind"], groups: Pick<Group, "id" | "kind" | "name" | "access">[], limited: ReadonlySet<string> = new Set()): string {
  if (kind === "things") return "Device groups that are not a person";
  const rows = groups.filter((group) => group.kind === kind);
  const paused = rows.filter((group) => group.access === "paused").map((group) => group.name);
  const offline = rows.filter((group) => group.access === "blocked").map((group) => group.name);
  const partly = rows.filter((group) => group.access !== "paused" && group.access !== "blocked" && limited.has(group.id)).map((group) => group.name);
  if (!paused.length && !offline.length && !partly.length) return "Everyone online right now";
  return [
    paused.length ? `${paused.join(" and ")} blocked` : "",
    offline.length ? `${offline.join(" and ")} in a no-internet window` : "",
    partly.length ? `${partly.join(" and ")} limited` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** An open card's action row under its marks. */
export const GROUP_CARD_COPY = {
  /** An open card's way to close, since its header button takes the caret's corner. */
  showLess: "Show less ⌃",
  details: "Details",
  detailsLabel: (name: string) => `Details for ${name}`,
} as const;
