import { isEnglish, listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { Group } from "./types";

/**
 * The Family and Things pages' heading: the title, and the line under it. On Family it names who
 * is blocked, who is in a no-internet window and whose card reads Limited (a rule blocks part of
 * their internet, `limited` holds their group ids), or says everyone is online.
 */
export function groupPageTitle(kind: Group["kind"], { t }: Words): string {
  return kind === "family" ? t("groups.pageFamily") : t("groups.pageThings");
}

export function groupPageSummary(
  kind: Group["kind"],
  groups: Pick<Group, "id" | "kind" | "name" | "access">[],
  limited: ReadonlySet<string> = new Set(),
  words: Words,
): string {
  const { t } = words;
  if (kind === "things") return t("groups.pageThingsSummary");
  const rows = groups.filter((group) => group.kind === kind);
  const paused = rows.filter((group) => group.access === "paused").map((group) => group.name);
  const offline = rows.filter((group) => group.access === "blocked").map((group) => group.name);
  const partly = rows.filter((group) => group.access !== "paused" && group.access !== "blocked" && limited.has(group.id)).map((group) => group.name);
  if (!paused.length && !offline.length && !partly.length) return t("groups.pageAllOnline");
  // English joins each name to the ones before it: "Ann and Ben and Cy".
  const joined = (names: string[]) => (isEnglish(words) ? names.reduce((before, name) => listText([before, name], words)) : listText(names, words));
  const all = (names: string[]) => ({ count: names.length, names: joined(names) });
  return [
    paused.length ? t("groups.pageBlocked", all(paused)) : "",
    offline.length ? t("groups.pageInWindow", all(offline)) : "",
    partly.length ? t("groups.pageLimited", all(partly)) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** An open card's action row under its marks. */
export function groupCardCopy({ t }: Words) {
  return {
    /** An open card's way to close, since its header button takes the caret's corner. */
    showLess: t("groups.cardShowLess"),
    details: t("groups.cardDetails"),
    detailsLabel: (name: string) => t("groups.cardDetailsFor", { name }),
  } as const;
}
